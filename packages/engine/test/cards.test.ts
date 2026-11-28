import { describe, expect, it } from 'vitest';
import { createDeck, cryptoRng, isCard, parseCards, rankOf, seededRng, shuffle, suitOf } from '../src';

describe('deck', () => {
  it('has 52 unique cards, 13 per suit', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck).size).toBe(52);
    for (const s of ['h', 'd', 'c', 's']) expect(deck.filter((c) => suitOf(c) === s)).toHaveLength(13);
    expect(deck.every(isCard)).toBe(true);
  });

  it('parses and ranks cards', () => {
    expect(parseCards('As Td 2c')).toEqual(['As', 'Td', '2c']);
    expect(rankOf('As')).toBe(14);
    expect(rankOf('2c')).toBe(2);
    expect(rankOf('Td')).toBe(10);
    expect(() => parseCards('Zz')).toThrow();
    expect(isCard('1h')).toBe(false);
  });
});

describe('shuffle', () => {
  it('is a permutation (crypto rng)', () => {
    const deck = shuffle(createDeck(), cryptoRng);
    expect(new Set(deck).size).toBe(52);
    expect(deck).not.toEqual(createDeck()); // probability of identity ~ 1/52!
  });

  it('is deterministic with a seeded rng', () => {
    expect(shuffle(createDeck(), seededRng(42))).toEqual(shuffle(createDeck(), seededRng(42)));
  });

  it('is approximately uniform (chi-square on first position)', () => {
    const counts = new Map<string, number>();
    const N = 52 * 400;
    const rng = cryptoRng;
    for (let i = 0; i < N; i++) {
      const c = shuffle(createDeck(), rng)[0]!;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const expected = N / 52;
    let chi = 0;
    for (const c of createDeck()) chi += ((counts.get(c) ?? 0) - expected) ** 2 / expected;
    // 51 degrees of freedom: p=0.0001 critical value is ~ 99.6
    expect(chi).toBeLessThan(100);
  });
});
