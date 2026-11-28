import { randomUUID } from 'node:crypto';
import type { RoomStatePayload, SessionDetail } from '@pokerroom/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db';
import { type Client, type Harness, baseConfig, drive, resetDb, sleep, startHarness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await h.rooms.drain();
  await resetDb();
});

let nameCounter = 0;
async function table(n: number, config = baseConfig) {
  const users = [];
  for (let i = 0; i < n; i++) users.push(await h.user(`Player${++nameCounter}`));
  const code = await h.createRoom(users[0]!.token, config);
  const clients: Client[] = [];
  for (const u of users) {
    const c = await h.client(u);
    await c.join(code);
    clients.push(c);
  }
  await clients[0]!.waitFor((p) => p.state.members.length === n);
  return { code, users, clients, admin: clients[0]! };
}

async function startGame(t: Awaited<ReturnType<typeof table>>) {
  await t.admin.must('admin:start');
  for (const c of t.clients) await c.waitFor((p) => p.state.hand?.stage === 'PREFLOP' && p.me.holeCards.length === 2, 10_000, 'first hand');
}

const totalChips = (p: RoomStatePayload) => p.state.accounts.reduce((s, a) => s + a.chips, 0);
const totalBuyIns = (p: RoomStatePayload) => p.state.accounts.reduce((s, a) => s + a.totalBuyIns, 0);

/** Every card string visible in a public payload (board + shown cards only). */
function publicCards(p: RoomStatePayload): string[] {
  const json = JSON.stringify(p.state);
  return [...json.matchAll(/"([2-9TJQKA][hdcs])"/g)].map((m) => m[1]!);
}

describe('multiplayer gameplay', () => {
  it('deals private cards only to their owners and keeps public state consistent', async () => {
    const t = await table(4);
    await startGame(t);
    const hands = t.clients.map((c) => c.latest!.me.holeCards);
    // all 8 hole cards distinct
    expect(new Set(hands.flat()).size).toBe(8);
    for (const c of t.clients) {
      const p = c.latest!;
      // public payload contains no hole cards pre-showdown and no deck
      expect(JSON.stringify(p.state)).not.toMatch(/holeCards|deck|burned/);
      expect(publicCards(p)).toEqual([]);
      expect(p.state.seats.every((s) => s.shownCards === null)).toBe(true);
    }
    // Every raw state event received by every client: own cards only, never others'.
    for (let i = 0; i < t.clients.length; i++) {
      const others = new Set(hands.filter((_, j) => j !== i).flat());
      for (const st of t.clients[i]!.states) {
        expect(st.me.holeCards.every((c) => !others.has(c))).toBe(true);
        if (st.state.hand && st.state.hand.stage !== 'COMPLETE') {
          expect(publicCards(st).every((c) => st.state.hand!.board.includes(c))).toBe(true);
        }
      }
    }
    // consistent public state: same version -> identical public payload
    const v = Math.min(...t.clients.map((c) => c.latest!.state.version));
    const byVersion = t.clients.map((c) => c.states.find((s) => s.state.version === v)?.state);
    for (const s of byVersion) expect(s).toEqual(byVersion[0]);
    // blinds posted, 500 buy-ins
    const s = t.admin.latest!.state;
    expect(totalBuyIns(t.admin.latest!)).toBe(2000);
    expect(s.hand!.potTotal).toBe(30);
    expect(s.seats.filter((x) => x.isSmallBlind)).toHaveLength(1);
    expect(s.seats.filter((x) => x.isBigBlind)).toHaveLength(1);
    expect(s.seats.filter((x) => x.isButton)).toHaveLength(1);
  });

  it('rejects out-of-turn, stale and duplicate actions', async () => {
    const t = await table(3);
    await startGame(t);
    const actor = t.clients.find((c) => c.myTurn)!;
    const other = t.clients.find((c) => !c.myTurn)!;
    expect(await other.act('fold')).toMatchObject({ ok: false, error: { code: 'NOT_YOUR_TURN' } });

    const p = actor.latest!;
    const payload = { actionId: randomUUID(), handNumber: p.state.hand!.handNumber, version: p.state.version, action: 'call' };
    const [r1, r2] = await Promise.all([actor.emit('game:action', payload), actor.emit('game:action', payload)]);
    expect(r1).toMatchObject({ ok: true, data: { duplicate: false } });
    expect(r2).toMatchObject({ ok: true, data: { duplicate: true } });
    const events = await db().gameEvent.count({ where: { actionId: payload.actionId } });
    expect(events).toBe(1);

    // stale: wrong hand number
    const next = t.clients.find((c) => c.myTurn) ?? (await Promise.race(t.clients.map((c) => c.waitFor(() => c.myTurn).then(() => c))));
    const np = next.latest!;
    expect(await next.emit('game:action', { actionId: randomUUID(), handNumber: np.state.hand!.handNumber + 5, version: np.state.version, action: 'fold' })).toMatchObject({
      ok: false,
      error: { code: 'STALE' },
    });
    // stale: version older than the start of this turn
    expect(await next.emit('game:action', { actionId: randomUUID(), handNumber: np.state.hand!.handNumber, version: 1, action: 'fold' })).toMatchObject({
      ok: false,
      error: { code: 'STALE' },
    });
    // invalid amount
    expect(await next.act('raise', 1)).toMatchObject({ ok: false, error: { code: 'BAD_AMOUNT' } });
    // malformed payload
    expect(await next.emit('game:action', { action: 'explode' })).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('plays many hands: button rotates, chips are conserved, ledger matches', async () => {
    const t = await table(4);
    await startGame(t);
    const buttons: number[] = [];
    let lastHand = 0;
    await drive(t.clients, () => {
      const s = t.admin.latest!.state;
      if (s.hand && s.hand.handNumber !== lastHand) {
        lastHand = s.hand.handNumber;
        buttons.push(s.hand.buttonSeat);
      }
      return (s.session?.handsPlayed ?? 0) >= 8;
    });
    expect(new Set(buttons.slice(0, 4)).size).toBe(4); // button visited every seat
    const p = t.admin.latest!;
    expect(totalChips(p)).toBe(totalBuyIns(p));
    // ledger sum per player equals their stack (between hands, or including committed chips)
    const sessionId = p.state.session!.id;
    const sums = await db().transactionLedger.groupBy({ by: ['userId'], where: { sessionId, transactionType: { not: 'FINAL_STACK' } }, _sum: { amount: true } });
    expect(sums.reduce((s, x) => s + (x._sum.amount ?? 0), 0)).toBe(2000 - (p.state.hand && p.state.hand.stage !== 'COMPLETE' ? p.state.hand.potTotal : 0));
    const hands = await db().pokerHand.count({ where: { sessionId, status: 'COMPLETED' } });
    expect(hands).toBeGreaterThanOrEqual(8);
    // encrypted hole cards at rest are not plaintext
    const ph = await db().playerHand.findFirst({ where: { hand: { sessionId } } });
    expect(Buffer.from(ph!.encryptedPrivateCards).toString('latin1')).not.toMatch(/[2-9TJQKA][hdcs]","[2-9TJQKA][hdcs]/);
  });

  it('handles all-ins and side pots end-to-end with correct accounting', async () => {
    const t = await table(4);
    await startGame(t);
    // Everyone shoves on the first hand: guarantees all-in + showdown.
    await drive(t.clients, () => (t.admin.latest!.state.session?.handsPlayed ?? 0) >= 1, {
      choose: (p) => {
        const l = p.me.legal!;
        if (l.canAllIn) return { action: 'allIn' };
        if (l.canCall) return { action: 'call' };
        return { action: 'check' };
      },
    });
    const p = await t.admin.waitFor((x) => x.state.hand?.stage === 'COMPLETE' || (x.state.session?.handsPlayed ?? 0) >= 1);
    expect(totalChips(p)).toBe(2000);
    const hand = await db().pokerHand.findFirst({ where: { handNumber: 1 } });
    const result = hand!.result as { pots: { amount: number }[]; winnings: Record<string, number>; shown: unknown[] };
    expect(result.pots.reduce((s, x) => s + x.amount, 0)).toBe(2000);
    expect(Object.values(result.winnings).reduce((s, x) => s + x, 0)).toBe(2000);
    expect(result.shown).toHaveLength(4);
    expect(hand!.communityCards).toHaveLength(5);
  });

  it('a player who closes the browser returns to the same seat with the same cards', async () => {
    const t = await table(3);
    await startGame(t);
    const victim = t.clients[1]!;
    const cardsBefore = victim.latest!.me.holeCards;
    const seatBefore = victim.latest!.state.seats.find((s) => s.userId === victim.user.id)!.seat;
    victim.disconnect();
    await t.admin.waitFor((p) => p.state.seats.find((s) => s.userId === victim.user.id)?.connected === false);
    // New socket, same token (browser reopened)
    const back = await h.client(victim.user);
    const view = await back.join(t.code);
    expect(view.me.holeCards).toEqual(cardsBefore);
    expect(view.state.seats.find((s) => s.userId === victim.user.id)!.seat).toBe(seatBefore);
    await t.admin.waitFor((p) => p.state.seats.find((s) => s.userId === victim.user.id)?.connected === true);
    expect(view.state.members).toHaveLength(3);
  });

  it('survives a server restart mid-hand without losing chips or cards', async () => {
    const t = await table(3);
    await startGame(t);
    // one action so the hand is mid-way
    const actor = t.clients.find((c) => c.myTurn)!;
    await actor.act('call');
    await t.admin.waitFor((p) => p.state.version > actor.latest!.state.version - 1);
    await sleep(50);
    const before = t.clients.map((c) => ({ cards: c.latest!.me.holeCards, user: c.user }));
    const stateBefore = t.admin.latest!.state;
    for (const c of t.clients) c.disconnect();
    h.rooms.forgetAll(); // "crash": in-memory actors gone, only the database remains
    const reconnected: Client[] = [];
    for (const b of before) {
      const c = await h.client(b.user);
      const v = await c.join(t.code);
      expect(v.me.holeCards).toEqual(b.cards);
      reconnected.push(c);
    }
    const after = reconnected[0]!.latest!.state;
    expect(after.hand!.handNumber).toBe(stateBefore.hand!.handNumber);
    expect(after.hand!.potTotal).toBe(stateBefore.hand!.potTotal);
    expect(after.hand!.actingUserId).toBe(stateBefore.hand!.actingUserId);
    expect(totalChips(reconnected[0]!.latest!)).toBe(1500);
    // and the game continues
    await drive(reconnected, () => (reconnected[0]!.latest!.state.session?.handsPlayed ?? 0) >= 2);
    expect(totalChips(reconnected[0]!.latest!)).toBe(1500);
  });

  it('times out an inactive player per policy (check if possible, else fold)', async () => {
    await h.close();
    h = await startHarness({ TURN_TIME_MS_OVERRIDE: '400' });
    const t = await table(3);
    await startGame(t);
    const first = t.clients.find((c) => c.myTurn)!;
    const p = await t.admin.waitFor((x) => x.state.log.some((l) => l.text.includes('timed out')), 5000, 'timeout');
    expect(p.state.log.find((l) => l.text.includes('timed out'))!.text).toContain(first.user.name);
    expect(p.state.log.find((l) => l.text.includes('timed out'))!.text).toContain('folds');
    await h.close();
    delete process.env.TURN_TIME_MS_OVERRIDE;
    h = await startHarness();
  });
});

describe('cash game rules', () => {
  it('rebuy after busting adds to buy-ins and the settlement balances', async () => {
    const t = await table(2);
    await startGame(t);
    // Both shove until someone busts
    await drive(t.clients, () => t.admin.latest!.state.accounts.some((a) => a.chips === 0), {
      choose: (p) => {
        const l = p.me.legal!;
        if (l.canAllIn) return { action: 'allIn' };
        if (l.canCall) return { action: 'call' };
        return { action: 'check' };
      },
    });
    const busted = t.clients.find((c) => t.admin.latest!.state.accounts.find((a) => a.userId === c.user.id)!.chips === 0)!;
    await busted.waitFor((p) => p.me.canRebuy, 5000, 'canRebuy');
    const r = await busted.must<{ pending: boolean }>('game:rebuy', { actionId: randomUUID() });
    const after = await busted.waitFor((p) => p.state.accounts.find((a) => a.userId === busted.user.id)!.totalBuyIns === 1000);
    expect(after.state.accounts.find((a) => a.userId === busted.user.id)!.rebuys).toBe(1);
    expect(totalBuyIns(after)).toBe(1500);
    expect(typeof r.pending).toBe('boolean');
    // Can't rebuy again while stack >= buy-in
    await busted.waitFor((p) => p.state.accounts.find((a) => a.userId === busted.user.id)!.chips >= 500 && !p.me.canRebuy);
    expect(await busted.emit('game:rebuy', { actionId: randomUUID() })).toMatchObject({ ok: false, error: { code: 'REBUY_NOT_ALLOWED' } });
  });

  it('a player can leave mid-session; their chips count in the final settlement', async () => {
    const t = await table(3);
    await startGame(t);
    await drive(t.clients, () => (t.admin.latest!.state.session?.handsPlayed ?? 0) >= 2);
    const leaver = t.clients[2]!;
    await leaver.must('room:leave');
    await t.admin.waitFor((p) => p.state.accounts.find((a) => a.userId === leaver.user.id)!.cashedOut === true, 10_000, 'cashed out');
    const remaining = t.clients.slice(0, 2);
    await drive(remaining, () => (t.admin.latest!.state.session?.handsPlayed ?? 0) >= 4);
    await t.admin.must('admin:end', { force: true });
    const end = await t.admin.waitFor((p) => p.state.status === 'ENDED');
    const detail = await h.api<SessionDetail>('GET', `/api/sessions/${end.state.settlementSessionId}`, undefined, t.users[0]!.token);
    expect(detail.body.settlement!.verified).toBe(true);
    expect(detail.body.settlement!.rows).toHaveLength(3);
    expect(detail.body.settlement!.rows.reduce((s, r) => s + r.net, 0)).toBe(0);
    // the leaver can still view the settlement
    const leaverView = await h.api<SessionDetail>('GET', `/api/sessions/${end.state.settlementSessionId}`, undefined, t.users[2]!.token);
    expect(leaverView.status).toBe(200);
  });

  it('admin succession when the admin leaves', async () => {
    const t = await table(3);
    await t.admin.must('room:leave');
    const p = await t.clients[1]!.waitFor((x) => x.state.adminId !== t.users[0]!.id);
    expect(p.state.adminId).toBe(t.users[1]!.id);
    expect(p.me.isAdmin).toBe(true);
  });

  it('pause stops new hands; resume continues', async () => {
    const t = await table(2);
    await startGame(t);
    await t.admin.must('admin:pause');
    await drive(t.clients, () => t.admin.latest!.state.hand?.stage === 'COMPLETE' || t.admin.latest!.state.hand === null, { maxSteps: 200 });
    const handsAtPause = t.admin.latest!.state.session!.handsPlayed;
    await sleep(300);
    expect(t.admin.latest!.state.session!.handsPlayed).toBe(handsAtPause);
    expect(t.admin.latest!.state.status).toBe('PAUSED');
    await t.admin.must('admin:resume');
    await t.admin.waitFor((p) => p.state.hand?.handNumber === handsAtPause + 1 && p.state.hand.stage === 'PREFLOP');
  });

  it('late joiner is dealt in on the next hand with a buy-in', async () => {
    const t = await table(2);
    await startGame(t);
    const late = await h.user(`Late${++nameCounter}`);
    const lc = await h.client(late);
    await lc.join(t.code);
    await drive([...t.clients, lc], () => (t.admin.latest!.state.hand?.handNumber ?? 0) >= 2 && t.admin.latest!.state.hand!.stage === 'PREFLOP');
    const p = await lc.waitFor((x) => x.me.holeCards.length === 2 && x.state.hand!.handNumber >= 2);
    expect(p.state.accounts.find((a) => a.userId === late.id)!.totalBuyIns).toBe(500);
    expect(totalChips(p)).toBe(1500);
  });
});

describe('end game and settlement', () => {
  it('end after current hand -> settlement visible to all, sum of nets is zero, immutable', async () => {
    const t = await table(4);
    await startGame(t);
    await drive(t.clients, () => (t.admin.latest!.state.session?.handsPlayed ?? 0) >= 3);
    const r = await t.admin.must<{ settled: boolean }>('admin:end', { force: false });
    if (!r.settled) {
      await t.admin.waitFor((p) => p.state.status === 'ENDING' || p.state.status === 'ENDED');
      await drive(t.clients, () => t.admin.latest!.state.status === 'ENDED');
    }
    for (const c of t.clients) {
      await c.waitFor((p) => p.state.status === 'ENDED');
      await c.waitFor(() => c.ended !== null, 3000, 'session:ended event');
    }
    const sessionId = t.admin.latest!.state.settlementSessionId!;
    const views = await Promise.all(t.users.map((u) => h.api<SessionDetail>('GET', `/api/sessions/${sessionId}`, undefined, u.token)));
    for (const v of views) {
      expect(v.status).toBe(200);
      expect(v.body.settlement).toEqual(views[0]!.body.settlement); // all players see the same settlement
    }
    const s = views[0]!.body.settlement!;
    expect(s.verified).toBe(true);
    expect(s.totalBuyIns).toBe(2000);
    expect(s.totalFinalStacks).toBe(2000);
    expect(s.rows.reduce((a, r2) => a + r2.net, 0)).toBe(0);
    for (const row of s.rows) expect(row.net).toBe(row.finalStack - row.totalBuyIns);
    // transfers settle all debts
    const bal = new Map(s.rows.map((r2) => [r2.userId, r2.net]));
    for (const tr of s.transfers) {
      bal.set(tr.fromUserId, bal.get(tr.fromUserId)! + tr.amount);
      bal.set(tr.toUserId, bal.get(tr.toUserId)! - tr.amount);
    }
    expect([...bal.values()].every((x) => x === 0)).toBe(true);
    // DB state
    const session = await db().pokerSession.findUnique({ where: { id: sessionId } });
    expect(session!.status).toBe('ENDED');
    expect(session!.endedAt).not.toBeNull();
    // No more hands, no more actions or rebuys
    expect((await t.clients[1]!.emit('game:rebuy', { actionId: randomUUID() })).ok).toBe(false);
    expect((await t.admin.emit('admin:end', { force: false })).ok).toBe(false);
    // CSV export
    const csv = await h.api<string>('GET', `/api/sessions/${sessionId}/settlement.csv`, undefined, t.users[0]!.token);
    expect(csv.status).toBe(200);
    expect(csv.body).toContain('"Player","Buy-ins","Final chips","Net"');
    // Outsiders cannot read it
    const outsider = await h.user(`Out${++nameCounter}`);
    expect((await h.api('GET', `/api/sessions/${sessionId}`, undefined, outsider.token)).status).toBe(403);
    // Dashboard reports my net
    const mine = await h.api<{ sessionId: string; myNet: number }[]>('GET', '/api/me/rooms', undefined, t.users[0]!.token);
    expect(mine.body.find((x) => x.sessionId === sessionId)!.myNet).toBe(s.rows.find((x) => x.userId === t.users[0]!.id)!.net);
  });

  it('force end mid-hand voids the hand and refunds every bet', async () => {
    const t = await table(3);
    await startGame(t);
    const stacksAtStart = Object.fromEntries(t.admin.latest!.state.accounts.map((a) => [a.userId, a.chips]));
    const actor = t.clients.find((c) => c.myTurn)!;
    await actor.act('raise', 60);
    await t.admin.must('admin:end', { force: true });
    const p = await t.admin.waitFor((x) => x.state.status === 'ENDED');
    for (const a of p.state.accounts) expect(a.chips).toBe(stacksAtStart[a.userId]);
    const detail = await h.api<SessionDetail>('GET', `/api/sessions/${p.state.settlementSessionId}`, undefined, t.users[0]!.token);
    expect(detail.body.settlement!.verified).toBe(true);
    expect(detail.body.settlement!.rows.every((r) => r.net === 0)).toBe(true);
    expect(detail.body.hands[0]!.status).toBe('VOIDED');
    const refunds = await db().transactionLedger.count({ where: { transactionType: 'HAND_VOID_REFUND' } });
    expect(refunds).toBeGreaterThan(0);
  });

  it('flags a tampered ledger instead of silently settling', async () => {
    const t = await table(2);
    await startGame(t);
    const sessionId = t.admin.latest!.state.session!.id;
    // Simulate corruption: an extra chip appears in the persisted ledger.
    await db().transactionLedger.create({ data: { sessionId, userId: t.users[1]!.id, transactionType: 'POT_WIN', amount: 7 } });
    await t.admin.must('admin:end', { force: true });
    const p = await t.admin.waitFor((x) => x.state.status === 'ENDED');
    const detail = await h.api<SessionDetail>('GET', `/api/sessions/${p.state.settlementSessionId}`, undefined, t.users[0]!.token);
    expect(detail.body.settlement!.verified).toBe(false);
    expect(detail.body.settlement!.notes).toMatch(/ledger balance/);
    expect(detail.body.settlement!.transfers).toEqual([]);
    expect(detail.body.status).toBe('ENDED_UNVERIFIED');
  });
});
