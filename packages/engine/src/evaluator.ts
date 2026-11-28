import { type Card, rankOf, suitOf } from './cards';

export enum HandCategory {
  HighCard = 1,
  OnePair = 2,
  TwoPair = 3,
  ThreeOfAKind = 4,
  Straight = 5,
  Flush = 6,
  FullHouse = 7,
  FourOfAKind = 8,
  StraightFlush = 9,
  RoyalFlush = 10,
}

export const CATEGORY_LABELS: Record<HandCategory, string> = {
  [HandCategory.HighCard]: 'High Card',
  [HandCategory.OnePair]: 'One Pair',
  [HandCategory.TwoPair]: 'Two Pair',
  [HandCategory.ThreeOfAKind]: 'Three of a Kind',
  [HandCategory.Straight]: 'Straight',
  [HandCategory.Flush]: 'Flush',
  [HandCategory.FullHouse]: 'Full House',
  [HandCategory.FourOfAKind]: 'Four of a Kind',
  [HandCategory.StraightFlush]: 'Straight Flush',
  [HandCategory.RoyalFlush]: 'Royal Flush',
};

export interface EvaluatedHand {
  category: HandCategory;
  /** Totally ordered strength: higher wins, equal means an exact tie. */
  value: number;
  /** The five cards that make the hand, ordered by significance. */
  best5: Card[];
  label: string;
}

const RANK_NAMES: Record<number, string> = {
  2: 'Twos', 3: 'Threes', 4: 'Fours', 5: 'Fives', 6: 'Sixes', 7: 'Sevens', 8: 'Eights',
  9: 'Nines', 10: 'Tens', 11: 'Jacks', 12: 'Queens', 13: 'Kings', 14: 'Aces',
};
const RANK_SINGLE: Record<number, string> = {
  2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight',
  9: 'Nine', 10: 'Ten', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace',
};

/** Encode category + up to 5 tiebreak ranks into one comparable integer (base 15). */
function encode(category: HandCategory, tiebreaks: number[]): number {
  let v = category;
  for (let i = 0; i < 5; i++) v = v * 15 + (tiebreaks[i] ?? 0);
  return v;
}

/** Evaluate exactly five cards. */
export function evaluate5(cards: Card[]): EvaluatedHand {
  if (cards.length !== 5) throw new Error('evaluate5 requires exactly 5 cards');
  const ranks = cards.map(rankOf);
  const isFlush = cards.every((c) => suitOf(c) === suitOf(cards[0]!));

  // Group ranks by count, then by rank, descending.
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);

  // Straight detection, including the wheel (A-2-3-4-5) where the ace plays low.
  const unique = [...counts.keys()].sort((a, b) => b - a);
  let straightHigh = 0;
  if (unique.length === 5) {
    if (unique[0]! - unique[4]! === 4) straightHigh = unique[0]!;
    else if (unique[0] === 14 && unique[1] === 5 && unique[4] === 2) straightHigh = 5;
  }

  // Order the cards by significance for display.
  const orderBy = (rankOrder: number[]): Card[] => {
    const remaining = [...cards];
    const out: Card[] = [];
    for (const r of rankOrder) {
      const idx = remaining.findIndex((c) => rankOf(c) === r);
      if (idx >= 0) out.push(remaining.splice(idx, 1)[0]!);
    }
    return out;
  };

  if (straightHigh && isFlush) {
    const order = straightHigh === 5 ? [5, 4, 3, 2, 14] : [0, 1, 2, 3, 4].map((i) => straightHigh - i);
    const category = straightHigh === 14 ? HandCategory.RoyalFlush : HandCategory.StraightFlush;
    return {
      category,
      value: encode(category, [straightHigh]),
      best5: orderBy(order),
      label: category === HandCategory.RoyalFlush ? 'Royal Flush' : `Straight Flush, ${RANK_SINGLE[straightHigh]} high`,
    };
  }
  const g0 = groups[0]!;
  const g1 = groups[1];
  if (g0[1] === 4) {
    const kicker = g1![0];
    return {
      category: HandCategory.FourOfAKind,
      value: encode(HandCategory.FourOfAKind, [g0[0], kicker]),
      best5: orderBy([g0[0], g0[0], g0[0], g0[0], kicker]),
      label: `Four of a Kind, ${RANK_NAMES[g0[0]]}`,
    };
  }
  if (g0[1] === 3 && g1 && g1[1] === 2) {
    return {
      category: HandCategory.FullHouse,
      value: encode(HandCategory.FullHouse, [g0[0], g1[0]]),
      best5: orderBy([g0[0], g0[0], g0[0], g1[0], g1[0]]),
      label: `Full House, ${RANK_NAMES[g0[0]]} full of ${RANK_NAMES[g1[0]]}`,
    };
  }
  if (isFlush) {
    const sorted = [...ranks].sort((a, b) => b - a);
    return {
      category: HandCategory.Flush,
      value: encode(HandCategory.Flush, sorted),
      best5: orderBy(sorted),
      label: `Flush, ${RANK_SINGLE[sorted[0]!]} high`,
    };
  }
  if (straightHigh) {
    const order = straightHigh === 5 ? [5, 4, 3, 2, 14] : [0, 1, 2, 3, 4].map((i) => straightHigh - i);
    return {
      category: HandCategory.Straight,
      value: encode(HandCategory.Straight, [straightHigh]),
      best5: orderBy(order),
      label: `Straight, ${RANK_SINGLE[straightHigh]} high`,
    };
  }
  const flatOrder = groups.flatMap(([r, n]) => Array<number>(n).fill(r));
  if (g0[1] === 3) {
    const kickers = groups.slice(1).map((g) => g[0]);
    return {
      category: HandCategory.ThreeOfAKind,
      value: encode(HandCategory.ThreeOfAKind, [g0[0], ...kickers]),
      best5: orderBy(flatOrder),
      label: `Three of a Kind, ${RANK_NAMES[g0[0]]}`,
    };
  }
  if (g0[1] === 2 && g1 && g1[1] === 2) {
    const kicker = groups[2]![0];
    return {
      category: HandCategory.TwoPair,
      value: encode(HandCategory.TwoPair, [g0[0], g1[0], kicker]),
      best5: orderBy(flatOrder),
      label: `Two Pair, ${RANK_NAMES[g0[0]]} and ${RANK_NAMES[g1[0]]}`,
    };
  }
  if (g0[1] === 2) {
    const kickers = groups.slice(1).map((g) => g[0]);
    return {
      category: HandCategory.OnePair,
      value: encode(HandCategory.OnePair, [g0[0], ...kickers]),
      best5: orderBy(flatOrder),
      label: `Pair of ${RANK_NAMES[g0[0]]}`,
    };
  }
  const sorted = [...ranks].sort((a, b) => b - a);
  return {
    category: HandCategory.HighCard,
    value: encode(HandCategory.HighCard, sorted),
    best5: orderBy(sorted),
    label: `High Card, ${RANK_SINGLE[sorted[0]!]}`,
  };
}

/** Best five-card hand from 5 to 7 cards (hole cards + board). */
export function evaluateBest(cards: Card[]): EvaluatedHand {
  if (cards.length < 5 || cards.length > 7) throw new Error('evaluateBest requires 5-7 cards');
  if (new Set(cards).size !== cards.length) throw new Error('Duplicate cards in evaluation');
  let best: EvaluatedHand | null = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const h = evaluate5([cards[a]!, cards[b]!, cards[c]!, cards[d]!, cards[e]!]);
            if (!best || h.value > best.value) best = h;
          }
  return best!;
}

/** Compare two evaluated hands: >0 if a wins, <0 if b wins, 0 for an exact tie. */
export function compareHands(a: EvaluatedHand, b: EvaluatedHand): number {
  return a.value - b.value;
}
