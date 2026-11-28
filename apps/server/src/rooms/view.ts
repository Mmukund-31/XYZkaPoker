/**
 * Builds the sanitized views sent to clients. This is the ONLY place that converts internal
 * state into payloads, so private data (deck, burn cards, other players' hole cards) can be
 * audited here: only `privateView` ever reads `holeCards`, and only for the requesting user.
 */
import { buildPots, isHandInProgress, legalActions } from '@pokerroom/engine';
import type { PrivateView, PublicHand, PublicRoomState, PublicSeat } from '@pokerroom/shared';
import { type RoomData, isActiveMember } from './state';

export function publicView(d: RoomData, isConnected: (userId: string) => boolean): PublicRoomState {
  const t = d.table;
  const hand = t?.hand ?? null;
  const memberById = new Map(d.members.map((m) => [m.userId, m]));
  const seats: PublicSeat[] = [];
  const showResult = hand?.stage === 'COMPLETE' ? hand.result : null;
  const shownBy = new Map((showResult?.shown ?? []).map((s) => [s.playerId, s.holeCards]));

  if (t) {
    for (const tp of t.players) {
      const m = memberById.get(tp.id);
      const hp = hand?.players.find((p) => p.id === tp.id);
      const inCurrent = !!hp && hand!.stage !== 'COMPLETE';
      seats.push({
        seat: tp.seat,
        userId: tp.id,
        name: m?.name ?? 'Player',
        avatarSeed: m?.avatarSeed ?? '',
        stack: inCurrent ? hp!.stack : tp.stack,
        streetBet: inCurrent ? hp!.streetBet : 0,
        inHand: !!hp,
        folded: !!hp?.folded,
        allIn: !!hp?.allIn && inCurrent,
        sittingOut: tp.sittingOut,
        connected: isConnected(tp.id),
        leaving: !!m?.leaving,
        isButton: hand?.buttonSeat === tp.seat,
        isSmallBlind: hand?.sbSeat === tp.seat,
        isBigBlind: hand?.bbSeat === tp.seat,
        shownCards: shownBy.get(tp.id) ?? null,
        lastAction: inCurrent ? (d.lastActions[tp.id] ?? null) : null,
      });
    }
  }
  // Members who have a seat but are not at the engine table yet (lobby, or waiting for next hand).
  for (const m of d.members) {
    if (!isActiveMember(m) || m.seat === null || seats.some((s) => s.userId === m.userId)) continue;
    seats.push({
      seat: m.seat,
      userId: m.userId,
      name: m.name,
      avatarSeed: m.avatarSeed,
      stack: d.status === 'LOBBY' ? d.config.buyIn : 0,
      streetBet: 0,
      inHand: false,
      folded: false,
      allIn: false,
      sittingOut: d.status !== 'LOBBY',
      connected: isConnected(m.userId),
      leaving: false,
      isButton: false,
      isSmallBlind: false,
      isBigBlind: false,
      shownCards: null,
      lastAction: null,
    });
  }
  seats.sort((a, b) => a.seat - b.seat);

  let publicHand: PublicHand | null = null;
  if (hand) {
    const inProgress = hand.stage !== 'COMPLETE';
    const collected = buildPots(
      hand.players.map((p) => ({ playerId: p.id, seat: p.seat, amount: p.totalBet - (inProgress ? p.streetBet : 0), folded: p.folded })),
    );
    const actingId = hand.actingSeat !== null ? (hand.players.find((p) => p.seat === hand.actingSeat)?.id ?? null) : null;
    publicHand = {
      handNumber: hand.handNumber,
      stage: hand.stage,
      board: [...hand.board],
      pots: inProgress ? collected : (hand.result?.pots.map((p) => ({ amount: p.amount, eligible: p.eligible })) ?? []),
      potTotal: hand.players.reduce((s, p) => s + p.totalBet, 0),
      currentBet: hand.currentBet,
      minRaiseTo: hand.currentBet === 0 ? hand.bigBlind : hand.currentBet + hand.lastRaiseSize,
      actingUserId: actingId,
      turnDeadline: actingId ? d.turnDeadline : null,
      buttonSeat: hand.buttonSeat,
      sbSeat: hand.sbSeat,
      bbSeat: hand.bbSeat,
      smallBlind: hand.smallBlind,
      bigBlind: hand.bigBlind,
      result: hand.result
        ? {
            uncontested: hand.result.uncontested,
            pots: hand.result.pots.map((p) => ({
              amount: p.amount,
              winners: p.winners.map((w) => ({ userId: w.playerId, amount: w.amount })),
              ...(p.handLabel ? { handLabel: p.handLabel } : {}),
            })),
            shown: hand.result.shown.map((s) => ({ userId: s.playerId, cards: [...s.holeCards], handLabel: s.hand.label })),
            winnings: { ...hand.result.winnings },
          }
        : null,
    };
  }

  return {
    version: d.version,
    serverNow: Date.now(),
    code: d.code,
    name: d.name,
    status: d.status,
    adminId: d.adminId,
    config: d.config,
    hasPassword: d.hasPassword,
    members: d.members
      .filter((m) => m.status !== 'REMOVED')
      .map((m) => ({
        userId: m.userId,
        name: m.name,
        avatarSeed: m.avatarSeed,
        role: m.role,
        status: m.status,
        ready: m.ready,
        connected: isConnected(m.userId),
        seat: m.seat,
        joinedAt: m.joinedAt,
      })),
    seats,
    hand: publicHand,
    session: d.session
      ? {
          id: d.session.id,
          startedAt: d.session.startedAt,
          handsPlayed: d.session.handsPlayed,
          paused: d.session.paused,
          endRequested: d.session.endRequested,
          nextHandAt: t && !isHandInProgress(t) ? d.nextHandAt : null,
        }
      : null,
    accounts: d.accounts.map((a) => {
      const tp = t?.players.find((p) => p.id === a.userId);
      const hp = hand && hand.stage !== 'COMPLETE' ? hand.players.find((p) => p.id === a.userId) : undefined;
      const tableChips = hp ? hp.stack + hp.totalBet : (tp?.stack ?? 0);
      return {
        userId: a.userId,
        name: a.name,
        totalBuyIns: a.totalBuyIns,
        rebuys: a.rebuys,
        chips: tableChips + a.cashedOut,
        cashedOut: !tp,
      };
    }),
    log: d.log.slice(-40),
    settlementSessionId: d.settlementSessionId,
  };
}

export function privateView(d: RoomData, userId: string, canRebuy: boolean): PrivateView {
  const t = d.table;
  const hand = t?.hand ?? null;
  const hp = hand?.players.find((p) => p.id === userId);
  const tp = t?.players.find((p) => p.id === userId);
  const inProgress = !!hand && hand.stage !== 'COMPLETE';
  const legal = t && inProgress ? legalActions(t, userId) : null;
  return {
    userId,
    handNumber: hand?.handNumber ?? null,
    holeCards: hp ? [...hp.holeCards] : [],
    legal,
    streetBet: inProgress && hp ? hp.streetBet : 0,
    stack: inProgress && hp ? hp.stack : (tp?.stack ?? 0),
    canRebuy,
    isAdmin: d.adminId === userId,
  };
}
