/**
 * RoomActor: the single authority for one room.
 *
 * - Every command runs through `enqueue`, so commands for a room execute strictly one at a time
 *   (no two players can act simultaneously, timers can't race with actions).
 * - `mutate` snapshots state, applies the change, persists it in ONE database transaction and
 *   only then broadcasts. If persistence fails the in-memory state is rolled back and the
 *   command is rejected – nothing is announced that wasn't saved.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import {
  type EngineEvent,
  type TableState,
  act as engineAct,
  addChips,
  canStartHand,
  createTable,
  isHandInProgress,
  seatPlayer,
  setBlinds,
  setSittingOut,
  startHand,
  timeoutAction,
  unseatPlayer,
  voidHand,
} from '@pokerroom/engine';
import {
  type GameActionInput,
  type RoomConfig,
  type RoomStatePayload,
  computeSettlement,
  formatChips,
} from '@pokerroom/shared';
import { db } from '../db';
import { env } from '../env';
import { AppError, forbidden } from '../errors';
import { encrypt, encryptJson, verifySecret } from '../security';
import { type AccountData, type MemberData, type RoomData, isActiveMember } from './state';
import { privateView, publicView } from './view';

type LedgerType = Prisma.TransactionLedgerCreateManyInput['transactionType'];

interface PendingEvent {
  type: string;
  payload: unknown;
  handNumber?: number;
  actionId?: string;
  actorId?: string;
}

class ChangeSet {
  events: PendingEvent[] = [];
  ledger: { userId: string; type: LedgerType; amount: number; handNumber?: number; referenceId?: string }[] = [];
  createSession = false;
  handStart: { handNumber: number; dealerSeat: number; sb: number; bb: number; players: { userId: string; seat: number; holeCards: string[]; startStack: number }[] } | null = null;
  handEnd: {
    handNumber: number;
    board: string[];
    status: 'COMPLETED' | 'VOIDED';
    result: unknown;
    players: { userId: string; totalContribution: number; winnings: number; folded: boolean; shown: boolean }[];
  } | null = null;
  settlement: {
    rows: unknown;
    transfers: unknown;
    totalBuyIns: number;
    totalFinalStacks: number;
    verified: boolean;
    discrepancy: number;
    notes: string | null;
    finals: { userId: string; finalStack: number; net: number }[];
  } | null = null;
  persist = true;
  turnChanged = false;
}

export interface SocketSink {
  emit(socketId: string, event: string, payload: unknown): void;
}

export interface ActorDeps {
  sink: SocketSink;
  /** For tests: deterministic timing. */
  now?: () => number;
}

export class RoomActor {
  private d: RoomData;
  private queue: Promise<unknown> = Promise.resolve();
  /** userId -> socket ids (not persisted). */
  private connections = new Map<string, Set<string>>();
  private disconnectedAt = new Map<string, number>();
  private passwordHash: string | null;
  private turnTimer: NodeJS.Timeout | null = null;
  private turnTimerKey = '';
  private nextHandTimer: NodeJS.Timeout | null = null;
  private adminTimer: NodeJS.Timeout | null = null;
  private disposed = false;
  private readonly now: () => number;

  constructor(
    data: RoomData,
    passwordHash: string | null,
    private readonly deps: ActorDeps,
  ) {
    this.d = data;
    this.passwordHash = passwordHash;
    this.now = deps.now ?? Date.now;
    // After a restart nobody is connected yet: treat everyone as disconnected from now.
    for (const m of data.members) this.disconnectedAt.set(m.userId, this.now());
  }

  get code() {
    return this.d.code;
  }
  get status() {
    return this.d.status;
  }
  /** Read-only snapshot for tests and REST. */
  get data(): Readonly<RoomData> {
    return this.d;
  }

  // -------------------------------------------------------------------------
  // Infrastructure
  // -------------------------------------------------------------------------

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  private async mutate<T>(fn: (cs: ChangeSet) => T | Promise<T>): Promise<T> {
    if (this.disposed) throw new AppError('ROOM_UNLOADED', 'Room is reloading, please retry', 503);
    const before = structuredClone(this.d);
    const cs = new ChangeSet();
    try {
      const result = await fn(cs);
      this.d.version += 1;
      if (cs.turnChanged) {
        this.d.turnVersion = this.d.version;
        const t = this.d.table;
        this.d.turnDeadline = t?.hand?.actingSeat !== null && t && isHandInProgress(t) ? this.now() + this.turnMs() : null;
      }
      if (cs.persist) await this.persist(cs);
      this.broadcast();
      if (before.status !== 'ENDED' && this.d.status === 'ENDED' && this.d.settlementSessionId) {
        for (const [, sockets] of this.connections)
          for (const sid of sockets) this.deps.sink.emit(sid, 'session:ended', { sessionId: this.d.settlementSessionId });
      }
      this.syncTimers();
      return result;
    } catch (err) {
      this.d = before;
      throw err;
    }
  }

  private persist(cs: ChangeSet) {
    const d = this.d;
    const snapshot = encryptJson(d);
    return db().$transaction(
      async (tx) => {
        if (cs.createSession && d.session) {
          await tx.pokerSession.create({ data: { id: d.session.id, roomId: d.roomId, startedAt: new Date(d.session.startedAt) } });
        }
        await tx.pokerRoom.update({
          where: { id: d.roomId },
          data: { status: d.status, adminId: d.adminId, snapshot, stateVersion: d.version, configuration: d.config as object, roomName: d.name },
        });
        for (const m of d.members) {
          await tx.roomPlayer.upsert({
            where: { roomId_userId: { roomId: d.roomId, userId: m.userId } },
            create: { roomId: d.roomId, userId: m.userId, role: m.role, seat: m.seat, status: m.status, joinedAt: new Date(m.joinedAt) },
            update: { role: m.role, seat: m.seat, status: m.status },
          });
        }
        if (d.session) {
          const sessionId = d.session.id;
          for (const a of d.accounts) {
            const stack = this.tableStack(a.userId);
            await tx.playerSession.upsert({
              where: { sessionId_userId: { sessionId, userId: a.userId } },
              create: { sessionId, userId: a.userId, totalBuyIns: a.totalBuyIns, rebuyCount: a.rebuys, currentStack: stack, cashedOut: a.cashedOut },
              update: { totalBuyIns: a.totalBuyIns, rebuyCount: a.rebuys, currentStack: stack, cashedOut: a.cashedOut },
            });
          }
          if (cs.handStart) {
            const h = cs.handStart;
            await tx.pokerHand.create({
              data: {
                sessionId,
                handNumber: h.handNumber,
                dealerPosition: h.dealerSeat,
                smallBlind: h.sb,
                bigBlind: h.bb,
                communityCards: [],
                players: {
                  create: h.players.map((p) => ({
                    userId: p.userId,
                    seat: p.seat,
                    startStack: p.startStack,
                    encryptedPrivateCards: encrypt(JSON.stringify(p.holeCards)),
                  })),
                },
              },
            });
          }
          if (cs.events.length) {
            const base = d.seq - cs.events.length;
            await tx.gameEvent.createMany({
              data: cs.events.map((e, i) => ({
                sessionId,
                seq: base + i + 1,
                handNumber: e.handNumber ?? null,
                eventType: e.type,
                eventPayload: (e.payload ?? {}) as object,
                actionId: e.actionId ?? null,
                actorId: e.actorId ?? null,
              })),
            });
          }
          if (cs.ledger.length) {
            await tx.transactionLedger.createMany({
              data: cs.ledger.map((l) => ({
                sessionId,
                userId: l.userId,
                transactionType: l.type,
                amount: l.amount,
                handNumber: l.handNumber ?? null,
                referenceId: l.referenceId ?? null,
              })),
            });
          }
          if (cs.handEnd) {
            const h = cs.handEnd;
            const hand = await tx.pokerHand.update({
              where: { sessionId_handNumber: { sessionId, handNumber: h.handNumber } },
              data: { status: h.status, communityCards: h.board, result: h.result as object, completedAt: new Date() },
            });
            for (const p of h.players) {
              await tx.playerHand.update({
                where: { handId_userId: { handId: hand.id, userId: p.userId } },
                data: { totalContribution: p.totalContribution, winnings: p.winnings, folded: p.folded, shownAtShowdown: p.shown },
              });
            }
            await tx.pokerSession.update({ where: { id: sessionId }, data: { totalHands: d.session.handsPlayed } });
          }
          if (cs.settlement) {
            const s = cs.settlement;
            await tx.sessionSettlement.create({
              data: {
                sessionId,
                totalContributions: s.totalBuyIns,
                totalFinalStacks: s.totalFinalStacks,
                accountingVerified: s.verified,
                discrepancy: s.discrepancy,
                rows: s.rows as object,
                transfers: s.transfers as object,
                currency: d.config.currency as object,
                notes: s.notes,
              },
            });
            for (const f of s.finals) {
              await tx.playerSession.update({
                where: { sessionId_userId: { sessionId, userId: f.userId } },
                data: { finalStack: f.finalStack, netResult: f.net },
              });
            }
            await tx.pokerSession.update({
              where: { id: sessionId },
              data: { status: s.verified ? 'ENDED' : 'ENDED_UNVERIFIED', endedAt: new Date(), totalHands: d.session.handsPlayed },
            });
          }
        }
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  private broadcast() {
    const pub = publicView(this.d, (id) => this.isConnected(id));
    for (const [userId, sockets] of this.connections) {
      const payload: RoomStatePayload = { state: pub, me: privateView(this.d, userId, this.canRebuy(userId)) };
      for (const sid of sockets) this.deps.sink.emit(sid, 'room:state', payload);
    }
  }

  /** Full state for one user (used on join/resync). */
  viewFor(userId: string): RoomStatePayload {
    return {
      state: publicView(this.d, (id) => this.isConnected(id)),
      me: privateView(this.d, userId, this.canRebuy(userId)),
    };
  }

  private turnMs(): number {
    const e = env();
    if (e.TURN_TIME_MS_OVERRIDE && e.NODE_ENV !== "production") return e.TURN_TIME_MS_OVERRIDE;
    return this.d.config.turnTimeSeconds * 1000;
  }

  private isConnected(userId: string) {
    return (this.connections.get(userId)?.size ?? 0) > 0;
  }

  dispose() {
    this.disposed = true;
    if (this.turnTimer) clearTimeout(this.turnTimer);
    if (this.nextHandTimer) clearTimeout(this.nextHandTimer);
    if (this.adminTimer) clearTimeout(this.adminTimer);
    this.turnTimer = this.nextHandTimer = this.adminTimer = null;
  }

  /** Wait for all queued commands to finish (tests). */
  idle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private member(userId: string): MemberData | undefined {
    return this.d.members.find((m) => m.userId === userId);
  }
  private requireMember(userId: string): MemberData {
    const m = this.member(userId);
    if (!m || !isActiveMember(m)) throw new AppError('NOT_MEMBER', 'You are not in this room', 403);
    return m;
  }
  private requireAdmin(userId: string) {
    this.requireMember(userId);
    if (this.d.adminId !== userId) throw forbidden('Only the room admin can do that');
  }
  private account(userId: string): AccountData | undefined {
    return this.d.accounts.find((a) => a.userId === userId);
  }
  private table(): TableState {
    if (!this.d.table) throw new AppError('NO_SESSION', 'The game has not started');
    return this.d.table;
  }
  private handInProgress() {
    return !!this.d.table && isHandInProgress(this.d.table);
  }
  private tableStack(userId: string): number {
    return this.d.table?.players.find((p) => p.id === userId)?.stack ?? 0;
  }
  private name(userId: string) {
    return this.member(userId)?.name ?? 'Player';
  }

  private event(cs: ChangeSet, type: string, payload: unknown, extra: Partial<PendingEvent> = {}) {
    this.d.seq += 1;
    cs.events.push({ type, payload, ...extra });
  }

  private ledger(cs: ChangeSet, userId: string, type: LedgerType, amount: number, handNumber?: number) {
    if (amount === 0) return;
    const a = this.account(userId);
    if (!a) throw new AppError('INTERNAL', 'Ledger entry for unknown account', 500);
    if (type !== 'FINAL_STACK') a.ledgerBalance += amount;
    cs.ledger.push({ userId, type, amount, ...(handNumber !== undefined ? { handNumber } : {}) });
  }

  private log(text: string) {
    const last = this.d.log[this.d.log.length - 1];
    this.d.log.push({ seq: (last?.seq ?? 0) + 1, at: this.now(), text });
    if (this.d.log.length > 60) this.d.log.splice(0, this.d.log.length - 60);
  }

  private canRebuy(userId: string): boolean {
    const s = this.d.session;
    const c = this.d.config;
    const a = this.account(userId);
    const tp = this.d.table?.players.find((p) => p.id === userId);
    if (!s || s.endRequested || this.d.status === 'ENDED' || !c.allowRebuys || !a || !tp || a.pendingRebuy) return false;
    if (c.maxRebuys > 0 && a.rebuys >= c.maxRebuys) return false;
    const hp = this.d.table?.hand && this.handInProgress() ? this.d.table.hand.players.find((p) => p.id === userId) : undefined;
    const stack = hp ? hp.stack + hp.totalBet : tp.stack;
    return stack < c.buyIn;
  }

  private firstFreeSeat(): number | null {
    const taken = new Set(this.d.members.filter((m) => isActiveMember(m) && m.seat !== null).map((m) => m.seat!));
    for (let s = 0; s < this.d.config.maxPlayers; s++) if (!taken.has(s)) return s;
    return null;
  }

  private ensureAccount(m: MemberData): AccountData {
    let a = this.account(m.userId);
    if (!a) {
      a = { userId: m.userId, name: m.name, totalBuyIns: 0, rebuys: 0, cashedOut: 0, ledgerBalance: 0, pendingRebuy: false };
      this.d.accounts.push(a);
    }
    return a;
  }

  /** Put a member on the engine table with a fresh buy-in (between hands only). */
  private seatWithBuyIn(cs: ChangeSet, m: MemberData) {
    const a = this.ensureAccount(m);
    const buyIn = this.d.config.buyIn;
    this.d.table = seatPlayer(this.table(), { id: m.userId, seat: m.seat!, stack: buyIn, sittingOut: false });
    a.totalBuyIns += buyIn;
    this.ledger(cs, m.userId, 'BUY_IN', buyIn);
    this.event(cs, 'BUY_IN', { userId: m.userId, amount: buyIn }, { actorId: m.userId });
    this.log(`${m.name} sits down with ${formatChips(buyIn)}`);
  }

  /** Remove a member from the engine table and bank their chips (between hands only). */
  private cashOut(cs: ChangeSet, m: MemberData) {
    const a = this.ensureAccount(m);
    const r = unseatPlayer(this.table(), m.userId);
    this.d.table = r.state;
    a.cashedOut += r.stack;
    a.pendingRebuy = false;
    this.ledger(cs, m.userId, 'CASH_OUT', -r.stack);
    this.event(cs, 'CASH_OUT', { userId: m.userId, amount: r.stack }, { actorId: m.userId });
    this.log(`${m.name} leaves the table with ${formatChips(r.stack)}`);
  }

  // -------------------------------------------------------------------------
  // Engine integration
  // -------------------------------------------------------------------------

  private absorb(cs: ChangeSet, events: EngineEvent[], meta: { actionId?: string; actorId?: string } = {}) {
    const handNumber = this.d.table?.hand?.handNumber;
    for (const e of events) {
      const extra: Partial<PendingEvent> = { ...(handNumber !== undefined ? { handNumber } : {}) };
      switch (e.type) {
        case 'HAND_STARTED':
          this.d.lastActions = {};
          this.d.graceUsed = [];
          cs.turnChanged = true;
          this.log(`Hand #${e.handNumber} begins`);
          break;
        case 'BLIND_POSTED':
          this.ledger(cs, e.playerId, 'BLIND', -e.amount, handNumber);
          this.d.lastActions[e.playerId] = { action: e.blind === 'SB' ? 'sb' : 'bb', amount: e.amount, toAmount: e.amount };
          break;
        case 'PLAYER_ACTED': {
          const typeMap: Record<string, LedgerType> = { call: 'CALL', bet: 'BET', raise: 'RAISE', allIn: 'ALL_IN' };
          if (e.amount > 0) this.ledger(cs, e.playerId, typeMap[e.action] ?? 'BET', -e.amount, handNumber);
          this.d.lastActions[e.playerId] = { action: e.action, amount: e.amount, toAmount: e.toAmount };
          cs.turnChanged = true;
          if (meta.actionId && meta.actorId === e.playerId) {
            extra.actionId = meta.actionId;
            extra.actorId = meta.actorId;
          }
          const verb =
            e.action === 'fold' ? 'folds' : e.action === 'check' ? 'checks' : e.action === 'call' ? `calls ${formatChips(e.amount)}` : e.action === 'allIn' ? `is all-in (${formatChips(e.toAmount)})` : `${e.action}s to ${formatChips(e.toAmount)}`;
          this.log(`${this.name(e.playerId)} ${verb}${e.auto ? ' (timed out)' : ''}`);
          break;
        }
        case 'STREET_DEALT':
          // Keep folded markers; clear bet chips for the new street.
          for (const [id, la] of Object.entries(this.d.lastActions)) if (la.action !== 'fold') delete this.d.lastActions[id];
          this.log(`${e.stage[0]}${e.stage.slice(1).toLowerCase()}: ${e.cards.join(' ')}`);
          break;
        case 'SHOWDOWN':
          for (const s of e.shown) this.log(`${this.name(s.playerId)} shows ${s.holeCards.join(' ')} (${s.handLabel})`);
          break;
        case 'POT_AWARDED':
          for (const w of e.winners) {
            this.ledger(cs, w.playerId, 'POT_WIN', w.amount, handNumber);
            this.log(`${this.name(w.playerId)} wins ${formatChips(w.amount)}${e.handLabel ? ` with ${e.handLabel}` : ''}`);
          }
          break;
        case 'HAND_VOIDED':
          for (const [id, amt] of Object.entries(e.refunds)) this.ledger(cs, id, 'HAND_VOID_REFUND', amt, handNumber);
          this.log(`Hand #${e.handNumber} voided – all bets returned`);
          break;
        case 'HAND_COMPLETED':
        case 'HOLE_CARDS_DEALT':
          break;
      }
      this.event(cs, e.type, e, extra);
    }
    if (this.d.table?.hand?.stage === 'COMPLETE' && events.some((e) => e.type === 'HAND_COMPLETED' || e.type === 'HAND_VOIDED')) {
      this.onHandComplete(cs, events.some((e) => e.type === 'HAND_VOIDED') ? 'VOIDED' : 'COMPLETED');
    }
  }

  /** Auto-fold players who asked to leave when the action reaches them. */
  private autoActLeavers(cs: ChangeSet) {
    let guard = 0;
    while (this.handInProgress() && this.d.table!.hand!.actingSeat !== null && guard++ < 20) {
      const h = this.d.table!.hand!;
      const p = h.players.find((x) => x.seat === h.actingSeat)!;
      if (!this.member(p.id)?.leaving) break;
      const r = engineAct(this.d.table!, { playerId: p.id, action: 'fold', auto: true });
      this.d.table = r.state;
      this.absorb(cs, r.events);
    }
  }

  private onHandComplete(cs: ChangeSet, status: 'COMPLETED' | 'VOIDED') {
    const t = this.table();
    const h = t.hand!;
    const s = this.d.session!;
    if (status === 'COMPLETED') s.handsPlayed += 1;
    cs.handEnd = {
      handNumber: h.handNumber,
      board: [...h.board],
      status,
      result: h.result
        ? {
            uncontested: h.result.uncontested,
            pots: h.result.pots,
            shown: h.result.shown.map((x) => ({ playerId: x.playerId, holeCards: x.holeCards, handLabel: x.hand.label })),
            winnings: h.result.winnings,
          }
        : null,
      players: h.players.map((p) => ({
        userId: p.id,
        totalContribution: status === 'VOIDED' ? 0 : p.totalBet,
        winnings: h.result?.winnings[p.id] ?? 0,
        folded: p.folded,
        shown: !!h.result?.shown.some((x) => x.playerId === p.id),
      })),
    };
    this.d.turnDeadline = null;

    // Accounting check: ledger-derived balance must equal the engine stack for every account.
    for (const a of this.d.accounts) {
      const stack = this.tableStack(a.userId);
      if (a.ledgerBalance !== stack) {
        const msg = `Hand #${h.handNumber}: ledger ${a.ledgerBalance} != stack ${stack} for ${a.name}`;
        console.error('[accounting]', msg);
        s.integrityErrors.push(msg);
      }
    }

    // Between-hand housekeeping.
    for (const m of this.d.members) {
      if (m.leaving && t.players.some((p) => p.id === m.userId)) {
        this.cashOut(cs, m);
        m.leaving = false;
        m.status = 'LEFT';
        m.seat = null;
      }
    }
    for (const a of this.d.accounts) {
      if (a.pendingRebuy) {
        a.pendingRebuy = false;
        if (this.d.table!.players.some((p) => p.id === a.userId) && !s.endRequested) this.applyRebuy(cs, a);
      }
    }
    for (const m of this.d.members) {
      if (m.timeouts >= 2) {
        const tp = this.d.table!.players.find((p) => p.id === m.userId);
        if (tp && !tp.sittingOut) {
          this.d.table = setSittingOut(this.d.table!, m.userId, true);
          this.log(`${m.name} is sitting out (timed out twice)`);
        }
      }
    }
    if (s.endRequested) return; // finalize is handled by the caller once the hand is done
    this.seatWaitingMembers(cs);
    this.applyBlindChanges(cs);
    this.d.nextHandAt = this.now() + env().NEXT_HAND_DELAY_MS;
  }

  private applyRebuy(cs: ChangeSet, a: AccountData) {
    const amount = this.d.config.buyIn;
    this.d.table = addChips(this.table(), a.userId, amount);
    a.totalBuyIns += amount;
    a.rebuys += 1;
    this.ledger(cs, a.userId, 'REBUY', amount);
    this.event(cs, 'REBUY', { userId: a.userId, amount }, { actorId: a.userId });
    this.log(`${a.name} rebuys for ${formatChips(amount)}`);
  }

  /** Members with a seat who are not yet on the engine table (late joiners) sit down. */
  private seatWaitingMembers(cs: ChangeSet) {
    if (!this.d.table || this.handInProgress()) return;
    for (const m of this.d.members) {
      if (m.status === 'SEATED' && m.seat !== null && !this.d.table.players.some((p) => p.id === m.userId)) {
        this.seatWithBuyIn(cs, m);
      }
    }
  }

  private applyBlindChanges(cs: ChangeSet) {
    const s = this.d.session!;
    const c = this.d.config;
    let next = s.pendingBlinds;
    if (!next && c.blindEscalation) {
      const due = s.blindLevelStartedAt + c.blindEscalation.everyMinutes * 60_000;
      if (this.now() >= due) {
        const t = this.table();
        const sb = Math.max(1, Math.round((t.config.smallBlind * c.blindEscalation.percent) / 100));
        const bb = Math.max(sb, Math.round((t.config.bigBlind * c.blindEscalation.percent) / 100));
        next = { smallBlind: sb, bigBlind: bb };
      }
    }
    if (next) {
      this.d.table = setBlinds(this.table(), next.smallBlind, next.bigBlind);
      s.pendingBlinds = null;
      s.blindLevelStartedAt = this.now();
      this.event(cs, 'BLINDS_CHANGED', next);
      this.log(`Blinds are now ${formatChips(next.smallBlind)}/${formatChips(next.bigBlind)}`);
    }
  }

  // -------------------------------------------------------------------------
  // Timers
  // -------------------------------------------------------------------------

  private syncTimers() {
    if (this.disposed) return;
    const d = this.d;
    const t = d.table;
    // Turn timer
    const key = t?.hand && isHandInProgress(t) && t.hand.actingSeat !== null ? `${t.hand.handNumber}:${d.turnVersion}:${d.turnDeadline}` : '';
    if (key !== this.turnTimerKey) {
      if (this.turnTimer) clearTimeout(this.turnTimer);
      this.turnTimer = null;
      this.turnTimerKey = key;
      if (key && d.turnDeadline) {
        const handNumber = t!.hand!.handNumber;
        const turnVersion = d.turnVersion;
        this.turnTimer = setTimeout(() => void this.onTurnTimeout(handNumber, turnVersion).catch(logErr), Math.max(0, d.turnDeadline - this.now()));
      }
    }
    // Next-hand timer
    if (this.nextHandTimer) clearTimeout(this.nextHandTimer);
    this.nextHandTimer = null;
    if (d.status === 'ACTIVE' && d.session && !d.session.paused && !d.session.endRequested && t && !isHandInProgress(t) && d.nextHandAt !== null) {
      this.nextHandTimer = setTimeout(() => void this.startNextHand().catch(logErr), Math.max(0, d.nextHandAt - this.now()));
    }
  }

  private onTurnTimeout(handNumber: number, turnVersion: number) {
    return this.enqueue(async () => {
      const t = this.d.table;
      if (!t?.hand || !isHandInProgress(t) || t.hand.handNumber !== handNumber || this.d.turnVersion !== turnVersion) return;
      const h = t.hand;
      const p = h.players.find((x) => x.seat === h.actingSeat);
      if (!p) return;
      // Disconnected players get one extra grace period per hand before the timeout policy applies.
      if (!this.isConnected(p.id) && !this.d.graceUsed.includes(p.id) && env().DISCONNECT_GRACE_MS > 0) {
        await this.mutate(async (cs) => {
          cs.persist = true;
          this.d.graceUsed.push(p.id);
          this.d.turnDeadline = this.now() + env().DISCONNECT_GRACE_MS;
          this.log(`${this.name(p.id)} is disconnected – waiting ${Math.round(env().DISCONNECT_GRACE_MS / 1000)}s`);
        });
        return;
      }
      await this.mutate(async (cs) => {
        const r = timeoutAction(this.table());
        this.d.table = r.state;
        const m = this.member(p.id);
        if (m) m.timeouts += 1;
        this.absorb(cs, r.events);
        this.autoActLeavers(cs);
        await this.maybeFinalize(cs);
      });
    });
  }

  private startNextHand() {
    return this.enqueue(async () => {
      const d = this.d;
      if (d.status !== 'ACTIVE' || !d.session || d.session.paused || d.session.endRequested || !d.table || isHandInProgress(d.table)) return;
      // Auto sit-out players who have been disconnected for a while so the table isn't stalled.
      let t = d.table;
      const now = this.now();
      const toSitOut: string[] = [];
      for (const p of t.players) {
        const m = this.member(p.id);
        const since = this.disconnectedAt.get(p.id);
        if (m && !p.sittingOut && !this.isConnected(p.id) && since !== undefined && now - since >= env().AUTO_SITOUT_MS) toSitOut.push(p.id);
      }
      const connectedActive = t.players.filter((p) => !p.sittingOut && p.stack > 0 && !toSitOut.includes(p.id)).length;
      await this.mutate(async (cs) => {
        cs.persist = toSitOut.length > 0;
        for (const id of toSitOut) {
          t = setSittingOut(t, id, true);
          const m = this.member(id)!;
          m.autoSatOut = true;
          this.log(`${m.name} is away (disconnected)`);
        }
        this.d.table = t;
        if (connectedActive < 2 || !canStartHand(t)) {
          this.d.nextHandAt = null; // wait until someone comes back / rebuys / sits in
          return;
        }
        cs.persist = true;
        const r = startHand(t);
        this.d.table = r.state;
        const h = r.state.hand!;
        cs.handStart = {
          handNumber: h.handNumber,
          dealerSeat: h.buttonSeat,
          sb: h.smallBlind,
          bb: h.bigBlind,
          players: h.players.map((p) => ({ userId: p.id, seat: p.seat, holeCards: [...p.holeCards], startStack: p.startStack })),
        };
        this.d.nextHandAt = null;
        this.absorb(cs, r.events);
        this.autoActLeavers(cs);
        await this.maybeFinalize(cs);
      });
    });
  }

  /** If the admin asked to end and no hand is running, settle now (same transaction as the last hand). */
  private async maybeFinalize(cs: ChangeSet) {
    if (this.d.session?.endRequested && !this.handInProgress() && this.d.status !== 'ENDED') await this.finalize(cs);
  }

  /** Called once after a load from the database (server restart): restart clocks fresh. */
  resumeAfterLoad() {
    const t = this.d.table;
    if (t && isHandInProgress(t) && t.hand!.actingSeat !== null) {
      this.d.turnDeadline = this.now() + this.turnMs();
    }
    if (this.d.nextHandAt !== null) this.d.nextHandAt = this.now() + env().NEXT_HAND_DELAY_MS;
    this.syncTimers();
  }

  /** Re-check whether a stalled table can deal again (after reconnect, rebuy, sit-in, join). */
  private kickNextHand() {
    const d = this.d;
    if (d.status === 'ACTIVE' && d.session && !d.session.paused && !d.session.endRequested && d.table && !isHandInProgress(d.table) && d.nextHandAt === null) {
      d.nextHandAt = this.now() + 1500;
    }
  }

  // -------------------------------------------------------------------------
  // Commands (public API, all serialized)
  // -------------------------------------------------------------------------

  /** Socket connected and authenticated for this room. */
  attach(userId: string, socketId: string) {
    return this.enqueue(async () => {
      const m = this.member(userId);
      if (!m || !isActiveMember(m)) {
        // Former members may still watch an ended room's settlement.
        if (!(m && this.d.status === 'ENDED')) throw new AppError('NOT_MEMBER', 'Join the room first', 403);
      }
      let set = this.connections.get(userId);
      if (!set) this.connections.set(userId, (set = new Set()));
      const wasDisconnected = set.size === 0;
      set.add(socketId);
      this.disconnectedAt.delete(userId);
      if (userId === this.d.adminId && this.adminTimer) {
        clearTimeout(this.adminTimer);
        this.adminTimer = null;
      }
      if (wasDisconnected && m && isActiveMember(m)) {
        await this.mutate(async (cs) => {
          cs.persist = false;
          if (m.autoSatOut && this.d.table?.players.some((p) => p.id === userId)) {
            this.d.table = setSittingOut(this.d.table, userId, false);
            m.autoSatOut = false;
            m.timeouts = 0;
            cs.persist = true;
            this.log(`${m.name} is back`);
            this.kickNextHand();
          }
        });
      }
      return this.viewFor(userId);
    });
  }

  detach(userId: string, socketId: string) {
    return this.enqueue(async () => {
      const set = this.connections.get(userId);
      if (!set || !set.delete(socketId)) return;
      if (set.size > 0) return;
      this.connections.delete(userId);
      this.disconnectedAt.set(userId, this.now());
      if (userId === this.d.adminId && this.d.status !== 'ENDED' && !this.adminTimer && !this.disposed) {
        this.adminTimer = setTimeout(() => void this.onAdminAbsent().catch(logErr), env().ADMIN_SUCCESSION_MS);
      }
      // Connection status is presence only; no need to persist.
      await this.mutate(async (cs) => {
        cs.persist = false;
      });
    });
  }

  private onAdminAbsent() {
    return this.enqueue(async () => {
      this.adminTimer = null;
      if (this.isConnected(this.d.adminId) || this.d.status === 'ENDED') return;
      await this.mutate((cs) => this.transferAdmin(cs, 'admin disconnected'));
    });
  }

  /**
   * Admin succession policy: the longest-present connected member becomes admin.
   * If nobody else is connected, the longest-present active member is chosen.
   */
  private transferAdmin(cs: ChangeSet, reason: string) {
    const candidates = this.d.members
      .filter((m) => isActiveMember(m) && m.userId !== this.d.adminId)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    const next = candidates.find((m) => this.isConnected(m.userId)) ?? candidates[0];
    if (!next) return;
    const prev = this.member(this.d.adminId);
    if (prev) prev.role = 'PLAYER';
    next.role = 'ADMIN';
    this.d.adminId = next.userId;
    this.event(cs, 'ADMIN_CHANGED', { from: prev?.userId ?? null, to: next.userId, reason });
    this.log(`${next.name} is now the room admin (${reason})`);
  }

  join(user: { id: string; name: string; avatarSeed: string }, password?: string) {
    return this.enqueue(async () => {
      const existing = this.member(user.id);
      if (existing && isActiveMember(existing)) return { rejoined: true }; // idempotent: same identity, same seat
      if (existing?.status === 'REMOVED') throw forbidden('You were removed from this room by the admin');
      if (this.d.status === 'ENDED') throw new AppError('ROOM_ENDED', 'This game has ended', 410);
      if (this.d.status === 'ENDING') throw new AppError('ROOM_ENDING', 'This game is ending', 409);
      if (this.passwordHash && !existing) {
        if (!password || !(await verifySecret(password, this.passwordHash))) throw new AppError('BAD_PASSWORD', 'Incorrect room password', 403);
      }
      const inSession = this.d.status !== 'LOBBY';
      if (inSession && !this.d.config.allowLateJoin) throw new AppError('LATE_JOIN_DISABLED', 'This game does not allow late joining', 403);
      const seat = this.firstFreeSeat();
      if (seat === null) throw new AppError('ROOM_FULL', 'The table is full', 409);

      await this.mutate(async (cs) => {
        let m = existing;
        if (m) {
          m.status = inSession ? 'SEATED' : 'JOINED';
          m.seat = seat;
          m.ready = false;
          m.leaving = false;
          m.timeouts = 0;
          m.autoSatOut = false;
          m.name = user.name;
        } else {
          m = {
            userId: user.id,
            name: user.name,
            avatarSeed: user.avatarSeed,
            role: 'PLAYER',
            status: inSession ? 'SEATED' : 'JOINED',
            ready: false,
            seat,
            joinedAt: this.now(),
            autoSatOut: false,
            leaving: false,
            timeouts: 0,
          };
          this.d.members.push(m);
        }
        this.disconnectedAt.set(user.id, this.now());
        // If the admin has left and nobody inherited the role, the newcomer takes it.
        const admin = this.member(this.d.adminId);
        if (!admin || !isActiveMember(admin)) this.transferAdmin(cs, 'previous admin left');
        if (this.d.session) this.event(cs, 'MEMBER_JOINED', { userId: user.id, seat }, { actorId: user.id });
        this.log(`${user.name} joined`);
        if (inSession && !this.handInProgress()) {
          this.seatWithBuyIn(cs, m);
          this.kickNextHand();
        } else if (inSession) {
          this.log(`${user.name} will be dealt in next hand`);
        }
      });
      return { rejoined: false };
    });
  }

  setReady(userId: string, ready: boolean) {
    return this.enqueue(async () => {
      const m = this.requireMember(userId);
      if (this.d.status !== 'LOBBY') throw new AppError('BAD_STATE', 'Ready only applies in the lobby');
      await this.mutate(() => {
        m.ready = ready;
      });
    });
  }

  changeSeat(userId: string, seat: number) {
    return this.enqueue(async () => {
      const m = this.requireMember(userId);
      if (this.d.status !== 'LOBBY') throw new AppError('BAD_STATE', 'Seats can only be changed in the lobby');
      if (seat >= this.d.config.maxPlayers) throw new AppError('BAD_SEAT', 'Seat out of range');
      if (this.d.members.some((x) => isActiveMember(x) && x.seat === seat && x.userId !== userId)) throw new AppError('SEAT_TAKEN', 'Seat taken');
      await this.mutate(() => {
        m.seat = seat;
      });
    });
  }

  updateConfig(userId: string, config: RoomConfig) {
    return this.enqueue(async () => {
      this.requireAdmin(userId);
      if (this.d.status !== 'LOBBY') throw new AppError('CONFIG_LOCKED', 'Settings are locked once the game starts');
      const activeCount = this.d.members.filter(isActiveMember).length;
      if (config.maxPlayers < activeCount) throw new AppError('BAD_CONFIG', `There are already ${activeCount} players in the room`);
      if (this.d.members.some((m) => isActiveMember(m) && m.seat !== null && m.seat >= config.maxPlayers))
        throw new AppError('BAD_CONFIG', 'Some players sit in seats beyond the new maximum');
      await this.mutate(async (cs) => {
        this.d.config = config;
        this.d.name = config.roomName;
        void cs;
        this.log('Room settings updated');
      });
    });
  }

  updateBlinds(userId: string, smallBlind: number, bigBlind: number) {
    return this.enqueue(async () => {
      this.requireAdmin(userId);
      if (bigBlind < smallBlind) throw new AppError('BAD_CONFIG', 'Big blind must be at least the small blind');
      if (!this.d.session?.paused) throw new AppError('BAD_STATE', 'Pause the game to change blinds');
      await this.mutate(async (cs) => {
        this.d.session!.pendingBlinds = { smallBlind, bigBlind };
        this.d.config = { ...this.d.config, smallBlind, bigBlind };
        if (!this.handInProgress()) this.applyBlindChanges(cs);
      });
    });
  }

  removeMember(adminId: string, userId: string) {
    return this.enqueue(async () => {
      this.requireAdmin(adminId);
      if (this.d.status !== 'LOBBY') throw new AppError('BAD_STATE', 'Players can only be removed before the game starts');
      if (userId === adminId) throw new AppError('BAD_REQUEST', 'You cannot remove yourself');
      const m = this.requireMember(userId);
      await this.mutate(() => {
        m.status = 'REMOVED';
        m.seat = null;
        this.log(`${m.name} was removed by the admin`);
      });
      const sockets = this.connections.get(userId);
      if (sockets) for (const sid of sockets) this.deps.sink.emit(sid, 'room:removed', { code: this.d.code });
      this.connections.delete(userId);
    });
  }

  start(userId: string) {
    return this.enqueue(async () => {
      this.requireAdmin(userId);
      if (this.d.status !== 'LOBBY') throw new AppError('BAD_STATE', 'The game has already started');
      const players = this.d.members.filter((m) => isActiveMember(m) && m.seat !== null);
      if (players.length < this.d.config.minPlayers) throw new AppError('NOT_ENOUGH_PLAYERS', `At least ${this.d.config.minPlayers} players are needed to start`);
      await this.mutate(async (cs) => {
        const now = this.now();
        this.d.session = {
          id: randomUUID(),
          startedAt: now,
          paused: false,
          endRequested: false,
          handsPlayed: 0,
          blindLevelStartedAt: now,
          pendingBlinds: null,
          integrityErrors: [],
          endedAt: null,
        };
        cs.createSession = true;
        this.d.table = createTable({ smallBlind: this.d.config.smallBlind, bigBlind: this.d.config.bigBlind, maxSeats: this.d.config.maxPlayers });
        this.d.status = 'ACTIVE';
        this.event(cs, 'SESSION_STARTED', { config: this.d.config }, { actorId: userId });
        this.log('The game has started');
        for (const m of players) {
          m.status = 'SEATED';
          this.seatWithBuyIn(cs, m);
        }
        this.d.nextHandAt = now + 1500;
      });
    });
  }

  action(userId: string, input: GameActionInput) {
    return this.enqueue(async () => {
      if (this.d.processedActionIds.includes(input.actionId)) return { duplicate: true };
      this.requireMember(userId);
      const t = this.d.table;
      if (!t?.hand || !isHandInProgress(t)) throw new AppError('NO_HAND', 'No hand in progress');
      if (input.handNumber !== t.hand.handNumber) throw new AppError('STALE', 'That action was for a previous hand');
      if (input.version < this.d.turnVersion) throw new AppError('STALE', 'The table changed – please try again');
      await this.mutate(async (cs) => {
        const r = engineAct(this.table(), {
          playerId: userId,
          action: input.action,
          ...(input.amount !== undefined ? { amount: input.amount } : {}),
        });
        this.d.table = r.state;
        const m = this.member(userId);
        if (m) m.timeouts = 0;
        this.d.processedActionIds.push(input.actionId);
        if (this.d.processedActionIds.length > 300) this.d.processedActionIds.splice(0, 100);
        this.absorb(cs, r.events, { actionId: input.actionId, actorId: userId });
        this.autoActLeavers(cs);
        await this.maybeFinalize(cs);
      });
      return { duplicate: false };
    });
  }

  rebuy(userId: string) {
    return this.enqueue(async () => {
      this.requireMember(userId);
      if (!this.canRebuy(userId)) throw new AppError('REBUY_NOT_ALLOWED', this.rebuyReason(userId));
      const a = this.account(userId)!;
      const pending = this.handInProgress();
      await this.mutate(async (cs) => {
        if (pending) {
          a.pendingRebuy = true;
          this.log(`${a.name} will rebuy after this hand`);
        } else {
          this.applyRebuy(cs, a);
          this.kickNextHand();
        }
      });
      return { pending };
    });
  }

  private rebuyReason(userId: string): string {
    const c = this.d.config;
    const a = this.account(userId);
    if (!c.allowRebuys) return 'Rebuys are disabled for this game';
    if (this.d.session?.endRequested) return 'The game is ending';
    if (a?.pendingRebuy) return 'Rebuy already requested';
    if (a && c.maxRebuys > 0 && a.rebuys >= c.maxRebuys) return `Maximum of ${c.maxRebuys} rebuys reached`;
    return `You can rebuy when your stack is below ${formatChips(c.buyIn)}`;
  }

  setSitOut(userId: string, sittingOut: boolean) {
    return this.enqueue(async () => {
      const m = this.requireMember(userId);
      if (!this.d.table?.players.some((p) => p.id === userId)) throw new AppError('NOT_SEATED', 'You are not at the table');
      await this.mutate(() => {
        this.d.table = setSittingOut(this.table(), userId, sittingOut);
        m.autoSatOut = false;
        m.timeouts = 0;
        this.log(`${m.name} ${sittingOut ? 'sits out' : 'is back in'}`);
        if (!sittingOut) this.kickNextHand();
      });
    });
  }

  /** Leave the room. In a session this cashes the player out (after the current hand if needed). */
  leave(userId: string) {
    return this.enqueue(async () => {
      const m = this.requireMember(userId);
      await this.mutate(async (cs) => {
        const t = this.d.table;
        const inHand = !!t?.hand && isHandInProgress(t) && t.hand.players.some((p) => p.id === userId && !p.folded);
        if (this.d.status === 'LOBBY' || !t || !t.players.some((p) => p.id === userId)) {
          m.status = 'LEFT';
          m.seat = null;
          m.ready = false;
          this.log(`${m.name} left`);
        } else if (inHand) {
          m.leaving = true;
          this.log(`${m.name} will leave after this hand`);
          this.autoActLeavers(cs);
          await this.maybeFinalize(cs);
        } else if (isHandInProgress(t)) {
          // Folded or not dealt in: leave at hand end without affecting play.
          m.leaving = true;
          this.log(`${m.name} will leave after this hand`);
        } else {
          this.cashOut(cs, m);
          m.status = 'LEFT';
          m.seat = null;
        }
        if (userId === this.d.adminId && m.status === 'LEFT') this.transferAdmin(cs, 'admin left');
        if (this.d.session) this.event(cs, 'MEMBER_LEFT', { userId }, { actorId: userId });
      });
    });
  }

  pause(userId: string) {
    return this.enqueue(async () => {
      this.requireAdmin(userId);
      if (this.d.status !== 'ACTIVE') throw new AppError('BAD_STATE', 'The game is not running');
      await this.mutate(async (cs) => {
        this.d.session!.paused = true;
        this.d.status = 'PAUSED';
        this.event(cs, 'SESSION_PAUSED', {}, { actorId: userId });
        this.log(this.handInProgress() ? 'Game will pause after this hand' : 'Game paused');
      });
    });
  }

  resume(userId: string) {
    return this.enqueue(async () => {
      this.requireAdmin(userId);
      if (this.d.status !== 'PAUSED') throw new AppError('BAD_STATE', 'The game is not paused');
      await this.mutate(async (cs) => {
        this.d.session!.paused = false;
        this.d.status = 'ACTIVE';
        this.d.nextHandAt = this.now() + 1500;
        this.seatWaitingMembers(cs);
        this.event(cs, 'SESSION_RESUMED', {}, { actorId: userId });
        this.log('Game resumed');
      });
    });
  }

  /**
   * End the session. Termination policy:
   *  - default: no new hands; the current hand plays to completion, then settle.
   *  - force: the current hand is voided (all bets refunded), then settle immediately.
   */
  end(userId: string, force: boolean) {
    return this.enqueue(async () => {
      this.requireAdmin(userId);
      if (this.d.status === 'ENDED') throw new AppError('BAD_STATE', 'The game has already ended');
      if (this.d.status === 'LOBBY') {
        await this.mutate(() => {
          this.d.status = 'ENDED';
          this.log('Room closed by the admin');
        });
        return { settled: false };
      }
      if (this.d.session!.endRequested && !force) return { settled: false };
      await this.mutate(async (cs) => {
        this.d.session!.endRequested = true;
        this.d.status = 'ENDING';
        this.event(cs, 'SESSION_END_REQUESTED', { force }, { actorId: userId });
        if (this.handInProgress()) {
          if (force) {
            const r = voidHand(this.table());
            this.d.table = r.state;
            this.absorb(cs, r.events);
          } else {
            this.log('Game will end after this hand');
          }
        }
        await this.maybeFinalize(cs);
      });
      return { settled: (this.d.status as string) === 'ENDED' };
    });
  }


  /** Freeze the session, verify accounting against the persisted ledger and save the settlement. */
  private async finalize(cs: ChangeSet) {
    const d = this.d;
    const s = d.session!;
    const t = this.table();
    if (isHandInProgress(t)) throw new AppError('INTERNAL', 'Cannot settle during a hand', 500);

    const sums = await db().transactionLedger.groupBy({
      by: ['userId', 'transactionType'],
      where: { sessionId: s.id },
      _sum: { amount: true },
    });
    const problems = [...s.integrityErrors];
    const rows = d.accounts.map((a) => ({
      userId: a.userId,
      name: a.name,
      totalBuyIns: a.totalBuyIns,
      finalStack: this.tableStack(a.userId) + a.cashedOut,
    }));
    for (const a of d.accounts) {
      const mine = sums.filter((x) => x.userId === a.userId && x.transactionType !== 'FINAL_STACK');
      const dbBalance = mine.reduce((acc, x) => acc + (x._sum.amount ?? 0), 0);
      const pending = cs.ledger.filter((l) => l.userId === a.userId && l.type !== 'FINAL_STACK').reduce((acc, l) => acc + l.amount, 0);
      const stack = this.tableStack(a.userId);
      if (dbBalance + pending !== stack) problems.push(`${a.name}: ledger balance ${dbBalance + pending} != table stack ${stack}`);
      const dbBuyIns = mine.filter((x) => x.transactionType === 'BUY_IN' || x.transactionType === 'REBUY').reduce((acc, x) => acc + (x._sum.amount ?? 0), 0);
      const pendingBuyIns = cs.ledger.filter((l) => l.userId === a.userId && (l.type === 'BUY_IN' || l.type === 'REBUY')).reduce((acc, l) => acc + l.amount, 0);
      if (dbBuyIns + pendingBuyIns !== a.totalBuyIns) problems.push(`${a.name}: ledger buy-ins ${dbBuyIns + pendingBuyIns} != recorded ${a.totalBuyIns}`);
    }
    const result = computeSettlement(rows);
    if (!result.verified) problems.push(`Totals mismatch: buy-ins ${result.totalBuyIns}, final chips ${result.totalFinalStacks}`);
    const verified = result.verified && problems.length === 0;

    for (const r of result.rows) this.ledger(cs, r.userId, 'FINAL_STACK', r.finalStack);
    cs.settlement = {
      rows: result.rows,
      transfers: verified ? result.transfers : [],
      totalBuyIns: result.totalBuyIns,
      totalFinalStacks: result.totalFinalStacks,
      verified,
      discrepancy: result.discrepancy,
      notes: problems.length ? problems.join('\n') : null,
      finals: result.rows.map((r) => ({ userId: r.userId, finalStack: r.finalStack, net: r.net })),
    };
    s.endedAt = this.now();
    d.status = 'ENDED';
    d.nextHandAt = null;
    d.turnDeadline = null;
    d.settlementSessionId = s.id;
    this.event(cs, 'SESSION_ENDED', { verified, totalBuyIns: result.totalBuyIns, totalFinalStacks: result.totalFinalStacks });
    this.log(verified ? 'Game over – settlement verified' : 'Game over – ACCOUNTING DISCREPANCY, settlement not verified');
    if (!verified) console.error('[settlement] discrepancy', d.code, problems);
  }
}

function logErr(e: unknown) {
  console.error('[room]', e);
}
