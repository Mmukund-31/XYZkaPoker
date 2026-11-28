import { describe, expect, it } from 'vitest';
import { RoomConfigSchema, chipsToMinor, computeSettlement, formatChipsAsCurrency, minimalTransfers } from '../src';

describe('computeSettlement', () => {
  const rows = [
    { userId: 'a', name: 'A', totalBuyIns: 500, finalStack: 900 },
    { userId: 'b', name: 'B', totalBuyIns: 500, finalStack: 650 },
    { userId: 'c', name: 'C', totalBuyIns: 500, finalStack: 300 },
    { userId: 'd', name: 'D', totalBuyIns: 500, finalStack: 150 },
  ];

  it('computes nets and verifies the books balance', () => {
    const s = computeSettlement(rows);
    expect(s.rows.map((r) => [r.name, r.net])).toEqual([
      ['A', 400],
      ['B', 150],
      ['C', -200],
      ['D', -350],
    ]);
    expect(s.totalBuyIns).toBe(2000);
    expect(s.totalFinalStacks).toBe(2000);
    expect(s.netSum).toBe(0);
    expect(s.verified).toBe(true);
    expect(s.biggestWinner!.name).toBe('A');
    expect(s.biggestLoser!.name).toBe('D');
  });

  it('produces transfers that settle every balance', () => {
    const s = computeSettlement(rows);
    expect(s.transfers.length).toBeLessThanOrEqual(3);
    const bal = new Map(s.rows.map((r) => [r.userId, r.net]));
    for (const t of s.transfers) {
      bal.set(t.fromUserId, bal.get(t.fromUserId)! + t.amount);
      bal.set(t.toUserId, bal.get(t.toUserId)! - t.amount);
    }
    expect([...bal.values()].every((v) => v === 0)).toBe(true);
  });

  it('flags discrepancies and refuses to produce transfers', () => {
    const s = computeSettlement([...rows.slice(0, 3), { userId: 'd', name: 'D', totalBuyIns: 500, finalStack: 160 }]);
    expect(s.verified).toBe(false);
    expect(s.discrepancy).toBe(10);
    expect(s.transfers).toEqual([]);
  });

  it('rejects non-integer values', () => {
    expect(() => computeSettlement([{ userId: 'a', name: 'A', totalBuyIns: 1.5, finalStack: 0 }])).toThrow();
  });

  it('handles rebuys and break-even players', () => {
    const s = computeSettlement([
      { userId: 'a', name: 'A', totalBuyIns: 1000, finalStack: 0 },
      { userId: 'b', name: 'B', totalBuyIns: 500, finalStack: 1500 },
      { userId: 'c', name: 'C', totalBuyIns: 500, finalStack: 500 },
    ]);
    expect(s.verified).toBe(true);
    expect(s.transfers).toEqual([{ fromUserId: 'a', fromName: 'A', toUserId: 'b', toName: 'B', amount: 1000 }]);
  });

  it('random balanced inputs always settle with <= n-1 transfers', () => {
    for (let t = 0; t < 300; t++) {
      const n = 2 + Math.floor(Math.random() * 9);
      const buy = Array.from({ length: n }, () => 100 * (1 + Math.floor(Math.random() * 5)));
      const total = buy.reduce((a, b) => a + b, 0);
      // random split of total
      const cuts = Array.from({ length: n - 1 }, () => Math.floor(Math.random() * (total + 1))).sort((a, b) => a - b);
      const finals = [...cuts, total].map((c, i) => c - (i ? cuts[i - 1]! : 0));
      const s = computeSettlement(buy.map((b, i) => ({ userId: `u${i}`, name: `U${i}`, totalBuyIns: b, finalStack: finals[i]! })));
      expect(s.verified).toBe(true);
      expect(s.transfers.length).toBeLessThanOrEqual(n - 1);
      const paid = s.transfers.reduce((a, x) => a + x.amount, 0);
      expect(paid).toBe(s.rows.filter((r) => r.net > 0).reduce((a, r) => a + r.net, 0));
      expect(minimalTransfers(s.rows).every((x) => x.amount > 0)).toBe(true);
    }
  });
});

describe('currency', () => {
  it('converts chips to minor units with integer math', () => {
    expect(chipsToMinor(500, { code: 'INR', chips: 1, minorUnits: 100 })).toBe(50000);
    expect(chipsToMinor(-350, { code: 'INR', chips: 1, minorUnits: 100 })).toBe(-35000);
    expect(chipsToMinor(5, { code: 'USD', chips: 100, minorUnits: 100 })).toBe(5); // 100 chips = $1
    expect(chipsToMinor(3, { code: 'USD', chips: 2, minorUnits: 1 })).toBe(2); // 1.5 -> 2
  });
  it('formats currency', () => {
    expect(formatChipsAsCurrency(400, { code: 'INR', chips: 1, minorUnits: 100 }, { signed: true })).toBe('+₹400');
    expect(formatChipsAsCurrency(-350, { code: 'USD', chips: 100, minorUnits: 100 })).toBe('-$3.50');
  });
});

describe('room config', () => {
  it('applies defaults and validates', () => {
    const c = RoomConfigSchema.parse({ roomName: 'Friday' });
    expect(c).toMatchObject({ minPlayers: 2, maxPlayers: 10, buyIn: 500, smallBlind: 10, bigBlind: 20, visibility: 'private' });
    expect(RoomConfigSchema.safeParse({ roomName: 'x', minPlayers: 6, maxPlayers: 4 }).success).toBe(false);
    expect(RoomConfigSchema.safeParse({ roomName: 'x', smallBlind: 20, bigBlind: 10 }).success).toBe(false);
    expect(RoomConfigSchema.safeParse({ roomName: 'x', maxPlayers: 11 }).success).toBe(false);
    expect(RoomConfigSchema.safeParse({ roomName: 'x', buyIn: 10.5 }).success).toBe(false);
  });
});
