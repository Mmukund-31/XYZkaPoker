/**
 * Card primitives. A card is a 2-character string: rank + suit, e.g. "As", "Td", "2c".
 * Strings keep state trivially serializable for snapshots and socket payloads.
 */
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;
export const SUITS = ['h', 'd', 'c', 's'] as const;

export type RankChar = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];
export type Card = `${RankChar}${Suit}`;

export const SUIT_NAMES: Record<Suit, string> = { h: 'Hearts', d: 'Diamonds', c: 'Clubs', s: 'Spades' };

/** Numeric rank, 2..14 (Ace = 14). */
export function rankOf(card: Card): number {
  return RANKS.indexOf(card[0] as RankChar) + 2;
}

export function suitOf(card: Card): Suit {
  return card[1] as Suit;
}

export function isCard(value: unknown): value is Card {
  return (
    typeof value === 'string' &&
    value.length === 2 &&
    (RANKS as readonly string[]).includes(value[0]!) &&
    (SUITS as readonly string[]).includes(value[1]!)
  );
}

export function parseCards(text: string): Card[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  return parts.map((p) => {
    if (!isCard(p)) throw new Error(`Invalid card: ${p}`);
    return p;
  });
}

/** Fresh ordered 52-card deck. */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(`${r}${s}`);
  return deck;
}
