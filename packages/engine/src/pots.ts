/**
 * Pot construction and distribution.
 *
 * Pots are derived purely from each player's total contribution to the hand, which makes
 * double counting impossible: every chip contributed lands in exactly one pot layer.
 */

export interface Contribution {
  playerId: string;
  seat: number;
  amount: number;
  folded: boolean;
}

export interface Pot {
  amount: number;
  /** Players who may win this pot (contributed to this layer and have not folded). */
  eligible: string[];
}

/**
 * Split contributions into a main pot and side pots.
 * Layers are cut at every distinct contribution level of a non-folded player. Chips from
 * folded players are added to the layers they reached but those players are never eligible.
 * Adjacent layers with identical eligibility are merged.
 */
export function buildPots(contributions: Contribution[]): Pot[] {
  const live = contributions.filter((c) => !c.folded && c.amount > 0);
  const levels = [...new Set(live.map((c) => c.amount))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const c of contributions) {
      amount += Math.max(0, Math.min(c.amount, level) - prev);
    }
    const eligible = live.filter((c) => c.amount >= level).map((c) => c.playerId);
    if (amount > 0) {
      const last = pots[pots.length - 1];
      if (last && sameSet(last.eligible, eligible)) last.amount += amount;
      else pots.push({ amount, eligible });
    }
    prev = level;
  }
  // Chips contributed by folded players above the highest live level (e.g. a player who bet
  // then folded to a smaller all-in can't happen, but a folded overbet can exist when every
  // live player is all-in for less). Those chips go to the top pot's eligible players.
  let overflow = 0;
  for (const c of contributions) overflow += Math.max(0, c.amount - prev);
  if (overflow > 0) {
    const last = pots[pots.length - 1];
    if (last) last.amount += overflow;
    else pots.push({ amount: overflow, eligible: [] });
  }
  return pots;
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/**
 * Split one pot among winners. House rule for odd chips: remaining chips are given one at a
 * time to the winners in clockwise order starting from the first seat left of the button.
 */
export function splitPot(
  amount: number,
  winners: { playerId: string; seat: number }[],
  buttonSeat: number,
  maxSeats: number,
): Map<string, number> {
  const result = new Map<string, number>();
  if (winners.length === 0) return result;
  const share = Math.floor(amount / winners.length);
  let remainder = amount - share * winners.length;
  const ordered = [...winners].sort(
    (a, b) => seatDistance(buttonSeat, a.seat, maxSeats) - seatDistance(buttonSeat, b.seat, maxSeats),
  );
  for (const w of ordered) {
    let won = share;
    if (remainder > 0) {
      won += 1;
      remainder -= 1;
    }
    result.set(w.playerId, won);
  }
  return result;
}

/** Clockwise distance from `from` to `to`, in 1..maxSeats (the button itself is farthest). */
export function seatDistance(from: number, to: number, maxSeats: number): number {
  const d = (to - from + maxSeats) % maxSeats;
  return d === 0 ? maxSeats : d;
}
