import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type TableState,
  act,
  canStartHand,
  createTable,
  legalActions,
  seatPlayer,
  seededRng,
  startHand,
  totalChips,
} from '../src';

/**
 * Property test: random players take random legal actions over many hands.
 * Invariants checked: chips are conserved, no negative stacks, folded players never win,
 * every hand terminates, and the engine never throws on a legal action.
 */
function simulate(seed: number, nPlayers: number, hands: number) {
  const rng = seededRng(seed);
  let t: TableState = createTable({ smallBlind: 5, bigBlind: 10, maxSeats: 10 });
  const seats = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].slice(0, nPlayers);
  for (let i = 0; i < nPlayers; i++) {
    t = seatPlayer(t, { id: `p${i}`, seat: seats[i]!, stack: 50 + rng.int(500), sittingOut: false });
  }
  const total = totalChips(t);
  let played = 0;
  for (let h = 0; h < hands && canStartHand(t); h++) {
    t = startHand(t, rng).state;
    let guard = 0;
    while (t.hand!.stage !== 'COMPLETE') {
      if (++guard > 500) throw new Error('hand did not terminate');
      const seat = t.hand!.actingSeat!;
      const p = t.hand!.players.find((x) => x.seat === seat)!;
      const la = legalActions(t, p.id)!;
      const choices: (() => TableState)[] = [];
      choices.push(() => act(t, { playerId: p.id, action: 'fold' }).state);
      if (la.canCheck) choices.push(() => act(t, { playerId: p.id, action: 'check' }).state);
      if (la.canCall) {
        choices.push(() => act(t, { playerId: p.id, action: 'call' }).state);
        choices.push(() => act(t, { playerId: p.id, action: 'call' }).state);
      }
      if (la.canBet || la.canRaise) {
        const span = la.maxTo - la.minTo;
        const to = la.minTo + (span > 0 ? rng.int(span + 1) : 0);
        choices.push(() => act(t, { playerId: p.id, action: la.canBet ? 'bet' : 'raise', amount: to }).state);
      }
      if (la.canAllIn) choices.push(() => act(t, { playerId: p.id, action: 'allIn' }).state);
      t = choices[rng.int(choices.length)]!();
      expect(totalChips(t)).toBe(total);
    }
    const res = t.hand!.result!;
    const folded = new Set(t.hand!.players.filter((x) => x.folded).map((x) => x.id));
    for (const id of Object.keys(res.winnings)) expect(folded.has(id)).toBe(false);
    const potSum = res.pots.reduce((s, pp) => s + pp.amount, 0);
    const wonSum = Object.values(res.winnings).reduce((s, v) => s + v, 0);
    expect(wonSum).toBe(potSum);
    for (const pl of t.players) expect(pl.stack).toBeGreaterThanOrEqual(0);
    expect(totalChips(t)).toBe(total);
    played++;
  }
  return played;
}

describe('random simulation', () => {
  it('conserves chips over thousands of random hands', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 31 }), fc.integer({ min: 2, max: 10 }), (seed, n) => {
        simulate(seed, n, 40);
      }),
      { numRuns: 400 },
    );
  });
});
