import { describe, expect, it } from 'vitest';
import { buildPots, splitPot } from '../src';

const c = (playerId: string, amount: number, folded = false, seat = 0) => ({ playerId, amount, folded, seat });

describe('buildPots', () => {
  it('single main pot when all equal', () => {
    expect(buildPots([c('a', 100), c('b', 100), c('c', 100)])).toEqual([{ amount: 300, eligible: ['a', 'b', 'c'] }]);
  });

  it('folded chips stay in pot but folder is not eligible', () => {
    expect(buildPots([c('a', 100), c('b', 100), c('c', 40, true)])).toEqual([{ amount: 240, eligible: ['a', 'b'] }]);
  });

  it('one short all-in creates a side pot', () => {
    // a all-in 50, b and c 200
    expect(buildPots([c('a', 50), c('b', 200), c('c', 200)])).toEqual([
      { amount: 150, eligible: ['a', 'b', 'c'] },
      { amount: 300, eligible: ['b', 'c'] },
    ]);
  });

  it('three different all-ins create layered side pots', () => {
    const pots = buildPots([c('a', 50), c('b', 120), c('c', 300), c('d', 300)]);
    expect(pots).toEqual([
      { amount: 200, eligible: ['a', 'b', 'c', 'd'] },
      { amount: 210, eligible: ['b', 'c', 'd'] },
      { amount: 360, eligible: ['c', 'd'] },
    ]);
    expect(pots.reduce((s, p) => s + p.amount, 0)).toBe(770);
  });

  it('uncalled excess forms a pot only the bettor can win', () => {
    expect(buildPots([c('a', 500), c('b', 200)])).toEqual([
      { amount: 400, eligible: ['a', 'b'] },
      { amount: 300, eligible: ['a'] },
    ]);
  });

  it('folded player who contributed to multiple layers', () => {
    // a all-in 50, d folded after putting 100, b & c 300
    const pots = buildPots([c('a', 50), c('b', 300), c('c', 300), c('d', 100, true)]);
    expect(pots).toEqual([
      { amount: 200, eligible: ['a', 'b', 'c'] },
      { amount: 550, eligible: ['b', 'c'] },
    ]);
  });

  it('never loses or duplicates chips', () => {
    for (let t = 0; t < 500; t++) {
      const n = 2 + Math.floor(Math.random() * 8);
      const cs = Array.from({ length: n }, (_, i) => c(`p${i}`, Math.floor(Math.random() * 1000), Math.random() < 0.3));
      if (cs.every((x) => x.folded)) cs[0]!.folded = false;
      const total = cs.reduce((s, x) => s + x.amount, 0);
      const pots = buildPots(cs);
      if (cs.some((x) => !x.folded && x.amount > 0)) expect(pots.reduce((s, p) => s + p.amount, 0)).toBe(total);
      for (const p of pots) for (const e of p.eligible) expect(cs.find((x) => x.playerId === e)!.folded).toBe(false);
    }
  });
});

describe('splitPot', () => {
  it('splits evenly', () => {
    const r = splitPot(100, [{ playerId: 'a', seat: 1 }, { playerId: 'b', seat: 3 }], 0, 6);
    expect([...r.values()]).toEqual([50, 50]);
  });

  it('odd chip goes to first winner left of the button', () => {
    // button seat 2, winners at seats 1 and 4 -> seat 4 is first clockwise from button
    const r = splitPot(101, [{ playerId: 'a', seat: 1 }, { playerId: 'b', seat: 4 }], 2, 6);
    expect(r.get('b')).toBe(51);
    expect(r.get('a')).toBe(50);
  });

  it('three-way split with two odd chips', () => {
    const r = splitPot(
      101,
      [
        { playerId: 'a', seat: 0 },
        { playerId: 'b', seat: 1 },
        { playerId: 'c', seat: 2 },
      ],
      1,
      3,
    );
    // order from button(1): c(2), a(0), b(1)
    expect(r.get('c')).toBe(34);
    expect(r.get('a')).toBe(34);
    expect(r.get('b')).toBe(33);
  });

  it('button seat is last in odd-chip order', () => {
    const r = splitPot(3, [{ playerId: 'btn', seat: 2 }, { playerId: 'x', seat: 3 }], 2, 6);
    expect(r.get('x')).toBe(2);
    expect(r.get('btn')).toBe(1);
  });
});
