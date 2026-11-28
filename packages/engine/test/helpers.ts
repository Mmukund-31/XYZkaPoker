import {
  type ActionType,
  type Card,
  type EngineEvent,
  type TableState,
  act,
  createDeck,
  createTable,
  parseCards,
  seatPlayer,
  seededRng,
  startHand,
} from '../src';

export function table(stacks: number[], opts: { sb?: number; bb?: number; maxSeats?: number; seats?: number[] } = {}): TableState {
  let t = createTable({ smallBlind: opts.sb ?? 10, bigBlind: opts.bb ?? 20, maxSeats: opts.maxSeats ?? 10 });
  stacks.forEach((stack, i) => {
    t = seatPlayer(t, { id: `p${i}`, seat: opts.seats?.[i] ?? i, stack, sittingOut: false });
  });
  return t;
}

/**
 * Start a hand and replace the shuffled deck with a rigged one.
 * `hole` maps player id -> "Xx Yy"; `board` is up to five cards dealt flop/turn/river.
 */
export function startRigged(t: TableState, hole: Record<string, string>, board = ''): { state: TableState; events: EngineEvent[] } {
  const r = startHand(t, seededRng(1));
  const state = structuredClone(r.state);
  const h = state.hand!;
  const used = new Set<Card>();
  for (const p of h.players) {
    const spec = hole[p.id];
    if (spec) {
      p.holeCards = parseCards(spec);
      p.holeCards.forEach((c) => used.add(c));
    }
  }
  const boardCards = parseCards(board);
  boardCards.forEach((c) => used.add(c));
  // Assign remaining hole cards for players without spec.
  const pool = createDeck().filter((c) => !used.has(c));
  for (const p of h.players) {
    if (!hole[p.id]) {
      p.holeCards = [pool.shift()!, pool.shift()!];
    }
  }
  // Already-dealt board (if hand ran out during startHand we don't support rigging).
  const rest = pool;
  const deck: Card[] = [];
  const takeBoard = (n: number) => {
    for (let i = 0; i < n; i++) deck.push(boardCards.length ? boardCards.shift()! : rest.shift()!);
  };
  deck.push(rest.shift()!); // burn
  takeBoard(3);
  deck.push(rest.shift()!); // burn
  takeBoard(1);
  deck.push(rest.shift()!); // burn
  takeBoard(1);
  deck.push(...rest);
  h.deck = deck;
  h.burned = [];
  h.board = [];
  return { state, events: r.events };
}

export type Step = [playerId: string, action: ActionType, amount?: number];

export function play(state: TableState, steps: Step[]): { state: TableState; events: EngineEvent[] } {
  const events: EngineEvent[] = [];
  let s = state;
  for (const [playerId, action, amount] of steps) {
    const r = act(s, { playerId, action, ...(amount !== undefined ? { amount } : {}) });
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

export const stacks = (t: TableState) => Object.fromEntries(t.players.map((p) => [p.id, p.stack]));
export const acting = (t: TableState) => t.hand!.players.find((p) => p.seat === t.hand!.actingSeat)?.id ?? null;
