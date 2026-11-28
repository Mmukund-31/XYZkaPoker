import { describe, expect, it } from 'vitest';
import { HandCategory, compareHands, evaluate5, evaluateBest, parseCards } from '../src';

const ev = (s: string) => evaluateBest(parseCards(s));
const cat = (s: string) => ev(s).category;
const cmp = (a: string, b: string) => Math.sign(compareHands(ev(a), ev(b)));

describe('hand categories', () => {
  it.each([
    ['As Ks Qs Js Ts 2d 3c', HandCategory.RoyalFlush],
    ['9h 8h 7h 6h 5h Ad Ac', HandCategory.StraightFlush],
    ['5d 4d 3d 2d Ad Kc Kh', HandCategory.StraightFlush], // steel wheel
    ['7c 7d 7h 7s 2d 3c 9h', HandCategory.FourOfAKind],
    ['Kc Kd Kh 2s 2d 3c 9h', HandCategory.FullHouse],
    ['Ah 9h 7h 4h 2h Kd Qc', HandCategory.Flush],
    ['9c 8d 7h 6s 5d Ac Ad', HandCategory.Straight],
    ['Ac Kd Qh Js Td 2c 3d', HandCategory.Straight], // broadway
    ['Ac 2d 3h 4s 5d Kc Kd', HandCategory.Straight], // wheel beats pair
    ['Qc Qd Qh 7s 2d 3c 9h', HandCategory.ThreeOfAKind],
    ['Jc Jd 4h 4s 2d 3c 9h', HandCategory.TwoPair],
    ['Tc Td 4h 6s 2d 3c 9h', HandCategory.OnePair],
    ['Ac Jd 4h 6s 2d 3c 9h', HandCategory.HighCard],
  ])('%s -> %s', (cards, expected) => {
    expect(cat(cards)).toBe(expected);
  });

  it('orders all categories correctly', () => {
    const ladder = [
      'Ac Jd 4h 6s 2d 3c 9h',
      'Tc Td 4h 6s 2d 3c 9h',
      'Jc Jd 4h 4s 2d 3c 9h',
      'Qc Qd Qh 7s 2d 3c 9h',
      'Ac 2d 3h 4s 5d Kc 9d',
      'Ah 9h 7h 4h 2h Kd Qc',
      'Kc Kd Kh 2s 2d 3c 9h',
      '7c 7d 7h 7s 2d 3c 9h',
      '9h 8h 7h 6h 5h Ad Ac',
      'As Ks Qs Js Ts 2d 3c',
    ];
    for (let i = 1; i < ladder.length; i++) expect(cmp(ladder[i]!, ladder[i - 1]!)).toBe(1);
  });
});

describe('straights', () => {
  it('wheel is the lowest straight', () => {
    expect(cmp('Ac 2d 3h 4s 5d Kc Qd', '2c 3d 4h 5s 6d Kc Qd')).toBe(-1);
    expect(ev('Ac 2d 3h 4s 5d Kc Qd').best5.map((c) => c[0])).toEqual(['5', '4', '3', '2', 'A']);
  });
  it('picks the highest straight from six connected cards', () => {
    const h = ev('4c 5d 6h 7s 8d 9c 2d');
    expect(h.category).toBe(HandCategory.Straight);
    expect(h.label).toBe('Straight, Nine high');
  });
  it('does not wrap around (Q-K-A-2-3 is not a straight)', () => {
    expect(cat('Qc Kd Ah 2s 3d 8c 9h')).toBe(HandCategory.HighCard);
  });
  it('straight flush beats a higher flush', () => {
    expect(cmp('5h 6h 7h 8h 9h 2c 3c', 'Ah Kh Jh 8h 3h 2c 3c')).toBe(1);
  });
});

describe('flushes', () => {
  it('uses the best five of six suited cards', () => {
    const h = ev('Ah Kh 9h 7h 4h 2h 3c');
    expect(h.category).toBe(HandCategory.Flush);
    expect(h.best5).toEqual(['Ah', 'Kh', '9h', '7h', '4h']);
  });
  it('compares flushes card by card', () => {
    expect(cmp('Ah Kh 9h 7h 4h 2c 3c', 'Ah Kh 9h 7h 3h 2c 3c')).toBe(1);
    expect(cmp('Ah Qh 9h 7h 4h 2c 3c', 'Ah Jh Th 9h 8h 2c 3c')).toBe(1);
  });
});

describe('full house', () => {
  it('two trips make a full house using the higher trips', () => {
    const h = ev('Kc Kd Kh 5s 5d 5c 2h');
    expect(h.category).toBe(HandCategory.FullHouse);
    expect(h.label).toBe('Full House, Kings full of Fives');
  });
  it('trips then pair rank', () => {
    expect(cmp('Kc Kd Kh 2s 2d 9c 8h', 'Qc Qd Qh As Ad 9c 8h')).toBe(1);
    expect(cmp('Kc Kd Kh 3s 3d 9c 8h', 'Kc Kd Kh 2s 2d 9c 8h')).toBe(1);
  });
  it('chooses the higher pair when two pairs plus trips', () => {
    expect(ev('Kc Kd Kh 3s 3d 9c 9h').label).toBe('Full House, Kings full of Nines');
  });
});

describe('kickers', () => {
  it('one pair kickers', () => {
    expect(cmp('Ac Ad Kh 7s 4d 3c 2h', 'Ac Ad Qh 7s 4d 3c 2h')).toBe(1);
    expect(cmp('Ac Ad Kh 8s 4d 3c 2h', 'Ac Ad Kh 7s 6d 3c 2h')).toBe(1);
  });
  it('two pair kicker and third pair is ignored', () => {
    expect(cmp('Jc Jd 4h 4s Ad 3c 2h', 'Jc Jd 4h 4s Kd 3c 2h')).toBe(1);
    // Three pairs: best two pairs + best kicker
    const h = ev('Jc Jd 4h 4s 9d 9c 2h');
    expect(h.label).toBe('Two Pair, Jacks and Nines');
    expect(h.best5.map((c) => c[0])).toEqual(['J', 'J', '9', '9', '4']);
  });
  it('quads kicker', () => {
    expect(cmp('7c 7d 7h 7s Ad 3c 2h', '7c 7d 7h 7s Kd 3c 2h')).toBe(1);
  });
  it('trips kickers', () => {
    expect(cmp('Qc Qd Qh As 2d 3c 5h', 'Qc Qd Qh Ks Jd 3c 5h')).toBe(1);
  });
  it('high card uses five cards only', () => {
    // 6th and 7th cards don't matter
    expect(cmp('Ac Kd 9h 7s 5d 3c 2h', 'Ac Kd 9h 7s 5d 4c 2h')).toBe(0);
  });
});

describe('ties', () => {
  it('board plays for both -> exact tie', () => {
    const board = 'As Ks Qs Js Ts';
    expect(cmp(`${board} 2c 3d`, `${board} 4h 5h`)).toBe(0);
  });
  it('identical straights tie regardless of suit', () => {
    expect(cmp('9c 8d 7h 6s 5d 2c 2d', '9h 8s 7c 6d 5h 3c 3d')).toBe(0);
  });
});

describe('validation', () => {
  it('rejects wrong counts and duplicates', () => {
    expect(() => evaluate5(parseCards('As Ks Qs Js'))).toThrow();
    expect(() => evaluateBest(parseCards('As As Qs Js Ts 2c'))).toThrow();
  });
  it('works with 5 and 6 cards', () => {
    expect(ev('As Ks Qs Js Ts').category).toBe(HandCategory.RoyalFlush);
    expect(ev('As Kd Qs Js 9d 9s').category).toBe(HandCategory.OnePair);
    expect(ev('As Ks Qs Js 9d 9s').category).toBe(HandCategory.Flush);
  });
});
