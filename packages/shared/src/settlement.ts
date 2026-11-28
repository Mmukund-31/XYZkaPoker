/**
 * Pure settlement math. Used by the server to finalize a session and by tests.
 * All values are integer chips.
 */

export interface SettlementInputRow {
  userId: string;
  name: string;
  totalBuyIns: number;
  finalStack: number;
}

export interface SettlementRow extends SettlementInputRow {
  net: number;
}

export interface Transfer {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amount: number;
}

export interface SettlementResult {
  rows: SettlementRow[];
  totalBuyIns: number;
  totalFinalStacks: number;
  netSum: number;
  verified: boolean;
  discrepancy: number;
  biggestWinner: SettlementRow | null;
  biggestLoser: SettlementRow | null;
  transfers: Transfer[];
}

export function computeSettlement(input: SettlementInputRow[]): SettlementResult {
  for (const r of input) {
    if (!Number.isInteger(r.totalBuyIns) || !Number.isInteger(r.finalStack) || r.totalBuyIns < 0 || r.finalStack < 0) {
      throw new Error(`Invalid accounting values for ${r.name}`);
    }
  }
  const rows: SettlementRow[] = input
    .map((r) => ({ ...r, net: r.finalStack - r.totalBuyIns }))
    .sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
  const totalBuyIns = rows.reduce((s, r) => s + r.totalBuyIns, 0);
  const totalFinalStacks = rows.reduce((s, r) => s + r.finalStack, 0);
  const netSum = rows.reduce((s, r) => s + r.net, 0);
  const discrepancy = totalFinalStacks - totalBuyIns;
  const verified = discrepancy === 0 && netSum === 0;
  const winners = rows.filter((r) => r.net > 0);
  const losers = rows.filter((r) => r.net < 0);
  return {
    rows,
    totalBuyIns,
    totalFinalStacks,
    netSum,
    verified,
    discrepancy,
    biggestWinner: winners[0] ?? null,
    biggestLoser: losers.length ? losers[losers.length - 1]! : null,
    // Transfers only make sense when the books balance.
    transfers: verified ? minimalTransfers(rows) : [],
  };
}

/**
 * Greedy settlement: repeatedly match the largest debtor with the largest creditor.
 * Produces at most n-1 transfers and the amounts always sum to the total winnings.
 */
export function minimalTransfers(rows: SettlementRow[]): Transfer[] {
  const creditors = rows.filter((r) => r.net > 0).map((r) => ({ ...r, left: r.net }));
  const debtors = rows.filter((r) => r.net < 0).map((r) => ({ ...r, left: -r.net }));
  const transfers: Transfer[] = [];
  while (creditors.length && debtors.length) {
    creditors.sort((a, b) => b.left - a.left || a.name.localeCompare(b.name));
    debtors.sort((a, b) => b.left - a.left || a.name.localeCompare(b.name));
    const c = creditors[0]!;
    const d = debtors[0]!;
    const amount = Math.min(c.left, d.left);
    transfers.push({ fromUserId: d.userId, fromName: d.name, toUserId: c.userId, toName: c.name, amount });
    c.left -= amount;
    d.left -= amount;
    if (c.left === 0) creditors.shift();
    if (d.left === 0) debtors.shift();
  }
  return transfers;
}
