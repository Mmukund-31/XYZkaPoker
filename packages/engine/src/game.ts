/**
 * No-Limit Texas Hold'em table engine.
 *
 * Design:
 *  - The state is plain JSON (serializable for snapshots).
 *  - Every mutation goes through a function that clones the state, applies the change,
 *    checks invariants and returns `{ state, events }`. The input state is never mutated.
 *  - The engine knows nothing about sockets, databases or timers.
 *  - Bet/raise amounts are expressed as "raise to" totals for the current street.
 */
import { type Card, createDeck } from './cards';
import { type Rng, cryptoRng, shuffle } from './rng';
import { type EvaluatedHand, evaluateBest } from './evaluator';
import { type Pot, buildPots, splitPot } from './pots';

export type Stage = 'PREFLOP' | 'FLOP' | 'TURN' | 'RIVER' | 'SHOWDOWN' | 'COMPLETE';
export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allIn';

export interface TableConfig {
  smallBlind: number;
  bigBlind: number;
  maxSeats: number;
}

export interface TablePlayer {
  id: string;
  seat: number;
  stack: number;
  sittingOut: boolean;
}

export interface HandPlayer {
  id: string;
  seat: number;
  /** Chips behind (not yet committed). */
  stack: number;
  startStack: number;
  holeCards: Card[];
  /** Chips committed on the current street. */
  streetBet: number;
  /** Chips committed during the whole hand. */
  totalBet: number;
  folded: boolean;
  allIn: boolean;
  /** Has voluntarily acted on the current street (blinds don't count). */
  hasActed: boolean;
}

export interface PotResult {
  amount: number;
  eligible: string[];
  winners: { playerId: string; amount: number }[];
  /** Hand description of the winners (absent when won uncontested). */
  handLabel?: string;
}

export interface HandResult {
  pots: PotResult[];
  /** Showdown hands for every player who reached showdown. */
  shown: { playerId: string; holeCards: Card[]; hand: EvaluatedHand }[];
  winnings: Record<string, number>;
  uncontested: boolean;
}

export interface HandState {
  handNumber: number;
  stage: Stage;
  buttonSeat: number;
  sbSeat: number;
  bbSeat: number;
  smallBlind: number;
  bigBlind: number;
  players: HandPlayer[];
  deck: Card[];
  burned: Card[];
  board: Card[];
  /** Highest streetBet on this street. */
  currentBet: number;
  /** Size of the last full bet/raise increment on this street (minimum raise). */
  lastRaiseSize: number;
  actingSeat: number | null;
  /** Chips in play at hand start; used by the conservation invariant. */
  chipsAtStart: number;
  result: HandResult | null;
}

export interface TableState {
  config: TableConfig;
  players: TablePlayer[];
  buttonSeat: number | null;
  handNumber: number;
  hand: HandState | null;
}

export type EngineEvent =
  | { type: 'HAND_STARTED'; handNumber: number; buttonSeat: number; sbSeat: number; bbSeat: number; players: { id: string; seat: number; stack: number }[] }
  | { type: 'BLIND_POSTED'; playerId: string; blind: 'SB' | 'BB'; amount: number; allIn: boolean }
  | { type: 'HOLE_CARDS_DEALT'; playerIds: string[] }
  | { type: 'PLAYER_ACTED'; playerId: string; action: ActionType; amount: number; toAmount: number; allIn: boolean; auto?: boolean }
  | { type: 'STREET_DEALT'; stage: 'FLOP' | 'TURN' | 'RIVER'; cards: Card[]; board: Card[] }
  | { type: 'SHOWDOWN'; shown: { playerId: string; holeCards: Card[]; handLabel: string }[] }
  | { type: 'POT_AWARDED'; potIndex: number; amount: number; winners: { playerId: string; amount: number }[]; handLabel?: string }
  | { type: 'HAND_COMPLETED'; handNumber: number; winnings: Record<string, number> }
  | { type: 'HAND_VOIDED'; handNumber: number; refunds: Record<string, number> };

export interface EngineResult {
  state: TableState;
  events: EngineEvent[];
}

export class EngineError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

export interface LegalActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  /** Minimum legal "to" amount for a bet/raise (not counting the all-in exception). */
  minTo: number;
  /** Maximum "to" amount (all chips). */
  maxTo: number;
  canAllIn: boolean;
}

const clone = <T>(v: T): T => structuredClone(v);

// ---------------------------------------------------------------------------
// Table management (only between hands)
// ---------------------------------------------------------------------------

export function createTable(config: TableConfig): TableState {
  if (config.maxSeats < 2 || config.maxSeats > 10) throw new EngineError('BAD_CONFIG', 'maxSeats must be 2-10');
  if (!Number.isInteger(config.smallBlind) || !Number.isInteger(config.bigBlind) || config.smallBlind < 1 || config.bigBlind < config.smallBlind)
    throw new EngineError('BAD_CONFIG', 'Blinds must be positive integers with BB >= SB');
  return { config: { ...config }, players: [], buttonSeat: null, handNumber: 0, hand: null };
}

export function isHandInProgress(state: TableState): boolean {
  return state.hand !== null && state.hand.stage !== 'COMPLETE';
}

function assertBetweenHands(state: TableState) {
  if (isHandInProgress(state)) throw new EngineError('HAND_IN_PROGRESS', 'Not allowed during a hand');
}

function assertChips(n: number) {
  if (!Number.isInteger(n) || n < 0) throw new EngineError('BAD_AMOUNT', 'Chip amounts must be non-negative integers');
}

export function seatPlayer(state: TableState, player: TablePlayer): TableState {
  assertBetweenHands(state);
  assertChips(player.stack);
  if (player.seat < 0 || player.seat >= state.config.maxSeats) throw new EngineError('BAD_SEAT', 'Seat out of range');
  if (state.players.some((p) => p.seat === player.seat)) throw new EngineError('SEAT_TAKEN', 'Seat already taken');
  if (state.players.some((p) => p.id === player.id)) throw new EngineError('ALREADY_SEATED', 'Player already seated');
  const next = clone(state);
  next.players.push({ ...player });
  next.players.sort((a, b) => a.seat - b.seat);
  return next;
}

export function unseatPlayer(state: TableState, playerId: string): { state: TableState; stack: number } {
  assertBetweenHands(state);
  const p = state.players.find((x) => x.id === playerId);
  if (!p) throw new EngineError('NOT_SEATED', 'Player not seated');
  const next = clone(state);
  next.players = next.players.filter((x) => x.id !== playerId);
  return { state: next, stack: p.stack };
}

export function addChips(state: TableState, playerId: string, amount: number): TableState {
  assertBetweenHands(state);
  assertChips(amount);
  const next = clone(state);
  const p = next.players.find((x) => x.id === playerId);
  if (!p) throw new EngineError('NOT_SEATED', 'Player not seated');
  p.stack += amount;
  return next;
}

/** Sitting out can be toggled at any time; it only affects who is dealt into the next hand. */
export function setSittingOut(state: TableState, playerId: string, sittingOut: boolean): TableState {
  const next = clone(state);
  const p = next.players.find((x) => x.id === playerId);
  if (!p) throw new EngineError('NOT_SEATED', 'Player not seated');
  p.sittingOut = sittingOut;
  return next;
}

export function setBlinds(state: TableState, smallBlind: number, bigBlind: number): TableState {
  assertBetweenHands(state);
  if (!Number.isInteger(smallBlind) || !Number.isInteger(bigBlind) || smallBlind < 1 || bigBlind < smallBlind)
    throw new EngineError('BAD_CONFIG', 'Invalid blinds');
  const next = clone(state);
  next.config.smallBlind = smallBlind;
  next.config.bigBlind = bigBlind;
  return next;
}

/** Players eligible to be dealt into the next hand. */
export function activePlayers(state: TableState): TablePlayer[] {
  return state.players.filter((p) => !p.sittingOut && p.stack > 0);
}

export function canStartHand(state: TableState): boolean {
  return !isHandInProgress(state) && activePlayers(state).length >= 2;
}

// ---------------------------------------------------------------------------
// Hand lifecycle
// ---------------------------------------------------------------------------

/** Next seat clockwise after `seat` among `seats` (sorted ascending). */
function nextSeat(seats: number[], seat: number): number {
  for (const s of seats) if (s > seat) return s;
  return seats[0]!;
}

export function startHand(state: TableState, rng: Rng = cryptoRng): EngineResult {
  if (isHandInProgress(state)) throw new EngineError('HAND_IN_PROGRESS', 'A hand is already in progress');
  const active = activePlayers(state);
  if (active.length < 2) throw new EngineError('NOT_ENOUGH_PLAYERS', 'At least two players with chips are required');

  const next = clone(state);
  const seats = active.map((p) => p.seat);
  // Moving button: advances to the next active seat clockwise.
  const buttonSeat = next.buttonSeat === null ? seats[0]! : nextSeat(seats, next.buttonSeat);
  const headsUp = seats.length === 2;
  // Heads-up: the button posts the small blind and acts first pre-flop.
  const sbSeat = headsUp ? buttonSeat : nextSeat(seats, buttonSeat);
  const bbSeat = nextSeat(seats, sbSeat);

  const deck = shuffle(createDeck(), rng);
  const players: HandPlayer[] = active.map((p) => ({
    id: p.id,
    seat: p.seat,
    stack: p.stack,
    startStack: p.stack,
    holeCards: [],
    streetBet: 0,
    totalBet: 0,
    folded: false,
    allIn: false,
    hasActed: false,
  }));

  const hand: HandState = {
    handNumber: next.handNumber + 1,
    stage: 'PREFLOP',
    buttonSeat,
    sbSeat,
    bbSeat,
    smallBlind: next.config.smallBlind,
    bigBlind: next.config.bigBlind,
    players,
    deck,
    burned: [],
    board: [],
    currentBet: 0,
    lastRaiseSize: next.config.bigBlind,
    actingSeat: null,
    chipsAtStart: players.reduce((s, p) => s + p.stack, 0),
    result: null,
  };
  next.handNumber = hand.handNumber;
  next.buttonSeat = buttonSeat;
  next.hand = hand;

  const events: EngineEvent[] = [
    {
      type: 'HAND_STARTED',
      handNumber: hand.handNumber,
      buttonSeat,
      sbSeat,
      bbSeat,
      players: players.map((p) => ({ id: p.id, seat: p.seat, stack: p.stack })),
    },
  ];

  // Post blinds (a short stack posts what it has and is all-in).
  const post = (seat: number, amount: number, blind: 'SB' | 'BB') => {
    const p = playerAt(hand, seat);
    const paid = Math.min(amount, p.stack);
    commit(p, paid);
    events.push({ type: 'BLIND_POSTED', playerId: p.id, blind, amount: paid, allIn: p.allIn });
  };
  post(sbSeat, hand.smallBlind, 'SB');
  post(bbSeat, hand.bigBlind, 'BB');
  // The amount to call pre-flop is always the full big blind, even if the BB is short.
  hand.currentBet = hand.bigBlind;

  // Deal two cards to each player, one at a time, starting left of the button.
  const order = dealOrder(hand);
  for (let round = 0; round < 2; round++) for (const p of order) p.holeCards.push(hand.deck.shift()!);
  events.push({ type: 'HOLE_CARDS_DEALT', playerIds: order.map((p) => p.id) });

  // First to act pre-flop: left of the big blind.
  hand.actingSeat = findNextToAct(hand, bbSeat);
  if (hand.actingSeat === null) {
    // Nobody can act (e.g. blinds put players all-in) – run it out.
    runOut(hand, events);
  } else if (bettingClosedPreflopSpecialCase(hand)) {
    runOut(hand, events);
  }
  finalizeIfDone(next, events);
  checkInvariants(next);
  return { state: next, events };
}

/**
 * Pre-flop edge: if only one player can still act and nobody else could ever respond
 * (everyone else all-in) and he already matches the bet, betting is closed.
 */
function bettingClosedPreflopSpecialCase(hand: HandState): boolean {
  return isRoundComplete(hand) && canActCount(hand) <= 1;
}

function dealOrder(hand: HandState): HandPlayer[] {
  const seats = hand.players.map((p) => p.seat);
  const out: HandPlayer[] = [];
  let s = hand.buttonSeat;
  for (let i = 0; i < seats.length; i++) {
    s = nextSeat(seats, s);
    out.push(playerAt(hand, s));
  }
  return out;
}

function playerAt(hand: HandState, seat: number): HandPlayer {
  const p = hand.players.find((x) => x.seat === seat);
  if (!p) throw new EngineError('INTERNAL', `No player at seat ${seat}`);
  return p;
}

function commit(p: HandPlayer, amount: number) {
  if (amount > p.stack || amount < 0) throw new EngineError('INTERNAL', 'Invalid commit');
  p.stack -= amount;
  p.streetBet += amount;
  p.totalBet += amount;
  if (p.stack === 0) p.allIn = true;
}

const canAct = (p: HandPlayer) => !p.folded && !p.allIn;
const canActCount = (hand: HandState) => hand.players.filter(canAct).length;
const liveCount = (hand: HandState) => hand.players.filter((p) => !p.folded).length;

function needsAction(hand: HandState, p: HandPlayer): boolean {
  return canAct(p) && (!p.hasActed || p.streetBet < hand.currentBet);
}

function isRoundComplete(hand: HandState): boolean {
  return hand.players.every((p) => !needsAction(hand, p));
}

/** Next player clockwise strictly after `fromSeat` who still needs to act, or null. */
function findNextToAct(hand: HandState, fromSeat: number): number | null {
  const seats = hand.players.map((p) => p.seat);
  let s = fromSeat;
  for (let i = 0; i < seats.length; i++) {
    s = nextSeat(seats, s);
    const p = playerAt(hand, s);
    if (needsAction(hand, p)) {
      // A lone player facing no bet with nobody left to respond has nothing to decide.
      if (canActCount(hand) === 1 && p.streetBet >= hand.currentBet) return null;
      return s;
    }
  }
  return null;
}

export function legalActions(state: TableState, playerId: string): LegalActions | null {
  const hand = state.hand;
  if (!hand || hand.actingSeat === null) return null;
  const p = hand.players.find((x) => x.id === playerId);
  if (!p || p.seat !== hand.actingSeat) return null;
  const toCall = Math.max(0, hand.currentBet - p.streetBet);
  const maxTo = p.streetBet + p.stack;
  // Re-raise right: not yet acted this street, or a full raise happened since the last action.
  const raiseOpen = !p.hasActed || hand.currentBet - p.streetBet >= hand.lastRaiseSize;
  const othersCanRespond = hand.players.some((x) => x.id !== p.id && canAct(x));
  const canAggress = raiseOpen && othersCanRespond && maxTo > hand.currentBet;
  const minTo = hand.currentBet === 0 ? Math.min(hand.bigBlind, maxTo) : Math.min(hand.currentBet + hand.lastRaiseSize, maxTo);
  return {
    canFold: true,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    callAmount: Math.min(toCall, p.stack),
    canBet: canAggress && hand.currentBet === 0,
    canRaise: canAggress && hand.currentBet > 0,
    minTo,
    maxTo,
    // All-in is always possible as a call; as a raise only when aggression is allowed.
    canAllIn: p.stack > 0 && (canAggress || maxTo <= hand.currentBet),
  };
}

export interface ActCommand {
  playerId: string;
  action: ActionType;
  /** "Raise to" total for bet/raise. Ignored for other actions. */
  amount?: number;
  auto?: boolean;
}

export function act(state: TableState, cmd: ActCommand): EngineResult {
  const hand = state.hand;
  if (!hand || hand.stage === 'COMPLETE' || hand.stage === 'SHOWDOWN') throw new EngineError('NO_HAND', 'No betting round in progress');
  if (hand.actingSeat === null) throw new EngineError('NO_ACTION', 'Nobody is to act');
  const actor = hand.players.find((p) => p.id === cmd.playerId);
  if (!actor) throw new EngineError('NOT_IN_HAND', 'Player is not in this hand');
  if (actor.seat !== hand.actingSeat) throw new EngineError('NOT_YOUR_TURN', 'It is not your turn');
  const legal = legalActions(state, cmd.playerId)!;

  const next = clone(state);
  const h = next.hand!;
  const p = playerAt(h, actor.seat);
  const events: EngineEvent[] = [];
  const toCall = Math.max(0, h.currentBet - p.streetBet);
  let paid = 0;
  let action: ActionType = cmd.action;

  const applyAggression = (to: number) => {
    // `to` is the new streetBet. Classify as full or incomplete raise.
    const increment = to - h.currentBet;
    paid = to - p.streetBet;
    commit(p, paid);
    if (increment >= h.lastRaiseSize || (h.currentBet === 0 && to >= h.bigBlind)) {
      h.lastRaiseSize = Math.max(increment, h.currentBet === 0 ? h.bigBlind : increment);
    }
    h.currentBet = Math.max(h.currentBet, to);
  };

  switch (cmd.action) {
    case 'fold':
      p.folded = true;
      break;
    case 'check':
      if (!legal.canCheck) throw new EngineError('ILLEGAL_ACTION', 'Cannot check facing a bet');
      break;
    case 'call': {
      if (!legal.canCall) throw new EngineError('ILLEGAL_ACTION', 'Nothing to call');
      paid = Math.min(toCall, p.stack);
      commit(p, paid);
      break;
    }
    case 'bet':
    case 'raise': {
      const isBet = cmd.action === 'bet';
      if (isBet && !legal.canBet) throw new EngineError('ILLEGAL_ACTION', h.currentBet > 0 ? 'Cannot bet facing a bet; raise instead' : 'Betting is not allowed');
      if (!isBet && !legal.canRaise) throw new EngineError('ILLEGAL_ACTION', h.currentBet === 0 ? 'Nothing to raise; bet instead' : 'Raising is not allowed');
      const to = cmd.amount;
      if (to === undefined || !Number.isInteger(to)) throw new EngineError('BAD_AMOUNT', 'Amount must be an integer');
      if (to > legal.maxTo) throw new EngineError('BAD_AMOUNT', `Maximum is ${legal.maxTo}`);
      if (to < legal.minTo && to !== legal.maxTo) throw new EngineError('BAD_AMOUNT', `Minimum is ${legal.minTo}`);
      if (to <= h.currentBet) throw new EngineError('BAD_AMOUNT', 'Raise must exceed the current bet');
      applyAggression(to);
      break;
    }
    case 'allIn': {
      if (!legal.canAllIn) throw new EngineError('ILLEGAL_ACTION', 'All-in is not allowed here');
      const to = p.streetBet + p.stack;
      if (to <= h.currentBet) {
        paid = p.stack;
        commit(p, paid);
      } else {
        applyAggression(to);
      }
      break;
    }
    default:
      throw new EngineError('ILLEGAL_ACTION', 'Unknown action');
  }
  p.hasActed = true;
  if (action === 'allIn' && !p.allIn) action = 'call'; // defensive; shouldn't happen
  events.push({
    type: 'PLAYER_ACTED',
    playerId: p.id,
    action,
    amount: paid,
    toAmount: p.streetBet,
    allIn: p.allIn,
    ...(cmd.auto ? { auto: true } : {}),
  });

  advance(next, events);
  checkInvariants(next);
  return { state: next, events };
}

/** Timeout policy: check if possible, otherwise fold. */
export function timeoutAction(state: TableState): EngineResult {
  const hand = state.hand;
  if (!hand || hand.actingSeat === null) throw new EngineError('NO_ACTION', 'Nobody is to act');
  const p = playerAt(hand, hand.actingSeat);
  const legal = legalActions(state, p.id)!;
  return act(state, { playerId: p.id, action: legal.canCheck ? 'check' : 'fold', auto: true });
}

function advance(state: TableState, events: EngineEvent[]) {
  const h = state.hand!;
  if (liveCount(h) === 1) {
    h.actingSeat = null;
    awardUncontested(state, events);
    return;
  }
  if (!isRoundComplete(h)) {
    const nextToAct = findNextToAct(h, h.actingSeat!);
    if (nextToAct !== null) {
      h.actingSeat = nextToAct;
      return;
    }
  }
  // Betting round over.
  h.actingSeat = null;
  if (canActCount(h) <= 1) {
    runOut(h, events);
  } else {
    nextStreet(h, events);
    if (h.stage !== 'SHOWDOWN') {
      h.actingSeat = findNextToAct(h, h.buttonSeat);
      if (h.actingSeat === null) runOut(h, events);
    }
  }
  finalizeIfDone(state, events);
}

function resetStreet(h: HandState) {
  for (const p of h.players) {
    p.streetBet = 0;
    p.hasActed = false;
  }
  h.currentBet = 0;
  h.lastRaiseSize = h.bigBlind;
}

function nextStreet(h: HandState, events: EngineEvent[]) {
  resetStreet(h);
  const deal = (n: number, stage: 'FLOP' | 'TURN' | 'RIVER') => {
    h.burned.push(h.deck.shift()!);
    const cards = h.deck.splice(0, n);
    h.board.push(...cards);
    h.stage = stage;
    events.push({ type: 'STREET_DEALT', stage, cards, board: [...h.board] });
  };
  switch (h.stage) {
    case 'PREFLOP':
      deal(3, 'FLOP');
      break;
    case 'FLOP':
      deal(1, 'TURN');
      break;
    case 'TURN':
      deal(1, 'RIVER');
      break;
    case 'RIVER':
      h.stage = 'SHOWDOWN';
      break;
    default:
      throw new EngineError('INTERNAL', `Cannot advance from ${h.stage}`);
  }
}

/** No more betting is possible: deal remaining streets and go to showdown. */
function runOut(h: HandState, events: EngineEvent[]) {
  h.actingSeat = null;
  while (h.stage !== 'SHOWDOWN') nextStreet(h, events);
}

function finalizeIfDone(state: TableState, events: EngineEvent[]) {
  const h = state.hand!;
  if (h.stage === 'SHOWDOWN') showdown(state, events);
}

function awardUncontested(state: TableState, events: EngineEvent[]) {
  const h = state.hand!;
  const winner = h.players.find((p) => !p.folded)!;
  const total = h.players.reduce((s, p) => s + p.totalBet, 0);
  winner.stack += total;
  const result: HandResult = {
    pots: [{ amount: total, eligible: [winner.id], winners: [{ playerId: winner.id, amount: total }] }],
    shown: [],
    winnings: { [winner.id]: total },
    uncontested: true,
  };
  events.push({ type: 'POT_AWARDED', potIndex: 0, amount: total, winners: [{ playerId: winner.id, amount: total }] });
  completeHand(state, result, events);
}

function showdown(state: TableState, events: EngineEvent[]) {
  const h = state.hand!;
  const live = h.players.filter((p) => !p.folded);
  const evaluated = new Map<string, EvaluatedHand>();
  for (const p of live) evaluated.set(p.id, evaluateBest([...p.holeCards, ...h.board]));

  const shown = dealOrder(h)
    .filter((p) => !p.folded)
    .map((p) => ({ playerId: p.id, holeCards: [...p.holeCards], hand: evaluated.get(p.id)! }));
  events.push({
    type: 'SHOWDOWN',
    shown: shown.map((s) => ({ playerId: s.playerId, holeCards: s.holeCards, handLabel: s.hand.label })),
  });

  const pots: Pot[] = buildPots(h.players.map((p) => ({ playerId: p.id, seat: p.seat, amount: p.totalBet, folded: p.folded })));
  const winnings: Record<string, number> = {};
  const potResults: PotResult[] = pots.map((pot, potIndex) => {
    let winnerIds: string[];
    if (pot.eligible.length === 1) winnerIds = pot.eligible;
    else {
      const best = Math.max(...pot.eligible.map((id) => evaluated.get(id)!.value));
      winnerIds = pot.eligible.filter((id) => evaluated.get(id)!.value === best);
    }
    const split = splitPot(
      pot.amount,
      winnerIds.map((id) => ({ playerId: id, seat: h.players.find((p) => p.id === id)!.seat })),
      h.buttonSeat,
      state.config.maxSeats,
    );
    const winners = [...split.entries()].map(([playerId, amount]) => ({ playerId, amount }));
    for (const w of winners) {
      winnings[w.playerId] = (winnings[w.playerId] ?? 0) + w.amount;
      h.players.find((p) => p.id === w.playerId)!.stack += w.amount;
    }
    const handLabel = pot.eligible.length > 1 ? evaluated.get(winnerIds[0]!)!.label : undefined;
    events.push({ type: 'POT_AWARDED', potIndex, amount: pot.amount, winners, ...(handLabel ? { handLabel } : {}) });
    return { amount: pot.amount, eligible: pot.eligible, winners, ...(handLabel ? { handLabel } : {}) };
  });

  completeHand(state, { pots: potResults, shown, winnings, uncontested: false }, events);
}

function completeHand(state: TableState, result: HandResult, events: EngineEvent[]) {
  const h = state.hand!;
  h.stage = 'COMPLETE';
  h.actingSeat = null;
  h.result = result;
  // Write stacks back to the table.
  for (const hp of h.players) {
    const tp = state.players.find((p) => p.id === hp.id);
    if (tp) tp.stack = hp.stack;
  }
  events.push({ type: 'HAND_COMPLETED', handNumber: h.handNumber, winnings: result.winnings });
}

/**
 * Void the current hand (used only when an admin force-ends a session mid-hand).
 * Every player gets back exactly what they put in this hand.
 */
export function voidHand(state: TableState): EngineResult {
  const h = state.hand;
  if (!h || h.stage === 'COMPLETE') throw new EngineError('NO_HAND', 'No hand in progress');
  const next = clone(state);
  const nh = next.hand!;
  const refunds: Record<string, number> = {};
  for (const p of nh.players) {
    refunds[p.id] = p.totalBet;
    p.stack += p.totalBet;
    p.totalBet = 0;
    p.streetBet = 0;
  }
  nh.stage = 'COMPLETE';
  nh.actingSeat = null;
  nh.result = { pots: [], shown: [], winnings: {}, uncontested: false };
  for (const hp of nh.players) {
    const tp = next.players.find((p) => p.id === hp.id);
    if (tp) tp.stack = hp.stack;
  }
  const events: EngineEvent[] = [{ type: 'HAND_VOIDED', handNumber: nh.handNumber, refunds }];
  checkInvariants(next);
  return { state: next, events };
}

// ---------------------------------------------------------------------------
// Invariants & helpers
// ---------------------------------------------------------------------------

export function potTotal(hand: HandState): number {
  return hand.players.reduce((s, p) => s + p.totalBet, 0);
}

export function checkInvariants(state: TableState) {
  for (const p of state.players) {
    if (!Number.isInteger(p.stack) || p.stack < 0) throw new EngineError('INVARIANT', `Invalid table stack for ${p.id}`);
  }
  const h = state.hand;
  if (!h) return;
  let sum = 0;
  for (const p of h.players) {
    if (p.stack < 0 || p.totalBet < 0 || p.streetBet < 0) throw new EngineError('INVARIANT', `Negative chips for ${p.id}`);
    sum += p.stack + (h.stage === 'COMPLETE' ? 0 : p.totalBet);
  }
  if (sum !== h.chipsAtStart) throw new EngineError('INVARIANT', `Chip conservation violated: ${sum} != ${h.chipsAtStart}`);
  const cards = [...h.deck, ...h.burned, ...h.board, ...h.players.flatMap((p) => p.holeCards)];
  if (cards.length !== 52 || new Set(cards).size !== 52) throw new EngineError('INVARIANT', 'Deck integrity violated');
}

/** Total chips owned by seated players (between hands) or in play (during a hand). */
export function totalChips(state: TableState): number {
  const h = state.hand;
  if (!h || h.stage === 'COMPLETE') return state.players.reduce((s, p) => s + p.stack, 0);
  const inHand = new Set(h.players.map((p) => p.id));
  return (
    state.players.filter((p) => !inHand.has(p.id)).reduce((s, p) => s + p.stack, 0) +
    h.players.reduce((s, p) => s + p.stack + p.totalBet, 0)
  );
}
