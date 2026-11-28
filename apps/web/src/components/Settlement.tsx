'use client';

import { type SessionDetail, formatChips, formatChipsAsCurrency } from '@pokerroom/shared';
import { motion } from 'framer-motion';
import { AlertTriangle, ArrowRight, BadgeCheck, Check, Copy, Download, FileJson, History, Home, Plus, TrendingDown, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Avatar } from '@/components/common';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { downloadWithAuth, saveBlob } from '@/lib/api';
import { PREFILL_KEY, cn, formatDuration } from '@/lib/utils';

export function settlementText(d: SessionDetail): string {
  const s = d.settlement!;
  const cur = s.currency;
  const lines = [`${d.roomName} — settlement`, `${new Date(d.startedAt).toLocaleString()} · ${d.totalHands} hands`, ''];
  for (const r of s.rows) {
    lines.push(`${r.name}: bought in ${formatChips(r.totalBuyIns)}, finished ${formatChips(r.finalStack)} → ${formatChips(r.net, { signed: true })} (${formatChipsAsCurrency(r.net, cur, { signed: true })})`);
  }
  if (s.transfers.length) {
    lines.push('', 'To settle up:');
    for (const t of s.transfers) lines.push(`• ${t.fromName} pays ${t.toName} ${formatChipsAsCurrency(t.amount, cur)} (${formatChips(t.amount)} chips)`);
  }
  lines.push('', s.verified ? '✓ Accounting verified: totals balance to zero.' : '⚠ Accounting NOT verified – see the discrepancy notes.');
  return lines.join('\n');
}

export function SettlementView({ detail, token, meId }: { detail: SessionDetail; token: string; meId: string }) {
  const toast = useToast();
  const router = useRouter();
  const [unit, setUnit] = useState<'chips' | 'money'>('money');
  const [copied, setCopied] = useState(false);
  const s = detail.settlement;
  if (!s) {
    return <p className="text-sm text-muted-foreground">This session hasn’t been settled yet.</p>;
  }
  const cur = s.currency;
  const fmt = (n: number, signed = false) => (unit === 'chips' ? formatChips(n, { signed }) : formatChipsAsCurrency(n, cur, { signed }));
  const winner = s.rows.find((r) => r.net > 0) ?? null;
  const loser = [...s.rows].reverse().find((r) => r.net < 0) ?? null;
  const duration = detail.endedAt ? new Date(detail.endedAt).getTime() - new Date(detail.startedAt).getTime() : 0;
  const me = s.rows.find((r) => r.userId === meId);

  return (
    <div className="space-y-6">
      {/* Headline */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Session settlement</div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{detail.roomName}</h1>
          <div className="mt-2">
            {s.verified ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-win/10 px-2.5 py-1 text-xs font-medium text-win" data-testid="settlement-verified">
                <BadgeCheck className="h-3.5 w-3.5" /> Accounting verified · totals balance to zero
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-loss/10 px-2.5 py-1 text-xs font-medium text-loss" data-testid="settlement-unverified">
                <AlertTriangle className="h-3.5 w-3.5" /> Accounting discrepancy – not verified
              </span>
            )}
          </div>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-xs" role="tablist" aria-label="Units">
          {(['money', 'chips'] as const).map((u) => (
            <button
              key={u}
              role="tab"
              aria-selected={unit === u}
              onClick={() => setUnit(u)}
              className={cn('rounded-md px-3 py-1.5 transition-colors', unit === u ? 'bg-surface-2 text-foreground' : 'text-muted-foreground')}
            >
              {u === 'money' ? cur.code : 'Chips'}
            </button>
          ))}
        </div>
      </div>

      {me && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn('rounded-2xl border p-5', me.net > 0 ? 'border-win/30 bg-win/[0.06]' : me.net < 0 ? 'border-loss/30 bg-loss/[0.06]' : 'border-border bg-surface')}
        >
          <div className="text-xs text-muted-foreground">Your result</div>
          <div className={cn('tabular mt-1 text-4xl font-semibold tracking-tight', me.net > 0 ? 'text-win' : me.net < 0 ? 'text-loss' : '')} data-testid="my-net">
            {fmt(me.net, true)}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            Bought in {fmt(me.totalBuyIns)} · finished with {fmt(me.finalStack)}
          </div>
        </motion.div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ['Total bought in', fmt(s.totalBuyIns)],
          ['Total final chips', fmt(s.totalFinalStacks)],
          ['Duration', formatDuration(duration)],
          ['Hands played', String(detail.totalHands)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-border bg-surface px-4 py-3">
            <div className="text-[11px] text-muted-foreground">{k}</div>
            <div className="tabular mt-0.5 text-base font-semibold">{v}</div>
          </div>
        ))}
      </div>

      {(winner || loser) && (
        <div className="grid gap-2 sm:grid-cols-2">
          {winner && (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
              <TrendingUp className="h-4 w-4 text-win" />
              <div className="text-sm">
                Biggest winner: <strong>{winner.name}</strong> <span className="tabular text-win">{fmt(winner.net, true)}</span>
              </div>
            </div>
          )}
          {loser && (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
              <TrendingDown className="h-4 w-4 text-loss" />
              <div className="text-sm">
                Biggest loser: <strong>{loser.name}</strong> <span className="tabular text-loss">{fmt(loser.net, true)}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-border">
        <table className="w-full text-sm" data-testid="settlement-table">
          <thead className="bg-surface text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">Player</th>
              <th className="px-4 py-2.5 text-right font-medium">Buy-ins</th>
              <th className="px-4 py-2.5 text-right font-medium">Final</th>
              <th className="px-4 py-2.5 text-right font-medium">Net P/L</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {s.rows.map((r, i) => (
              <motion.tr key={r.userId} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.05 * i }} data-testid="settlement-row">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={r.name} seed={r.userId} size={26} />
                    <span className="font-medium">{r.name}</span>
                    {r.userId === meId && <span className="text-xs text-muted-foreground">(you)</span>}
                  </div>
                </td>
                <td className="tabular px-4 py-3 text-right text-muted-foreground">{fmt(r.totalBuyIns)}</td>
                <td className="tabular px-4 py-3 text-right">{fmt(r.finalStack)}</td>
                <td className={cn('tabular px-4 py-3 text-right font-semibold', r.net > 0 ? 'text-win' : r.net < 0 ? 'text-loss' : 'text-muted-foreground')}>
                  {fmt(r.net, true)}
                </td>
              </motion.tr>
            ))}
          </tbody>
          <tfoot className="bg-surface text-xs">
            <tr>
              <td className="px-4 py-2.5 font-medium text-muted-foreground">Total</td>
              <td className="tabular px-4 py-2.5 text-right">{fmt(s.totalBuyIns)}</td>
              <td className="tabular px-4 py-2.5 text-right">{fmt(s.totalFinalStacks)}</td>
              <td className="tabular px-4 py-2.5 text-right font-semibold" data-testid="net-total">
                {fmt(s.totalFinalStacks - s.totalBuyIns, true)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {!s.verified && s.notes && (
        <div className="rounded-xl border border-loss/30 bg-loss/[0.06] p-4 text-xs text-loss">
          <div className="mb-1 font-semibold">Discrepancy details</div>
          <pre className="whitespace-pre-wrap font-mono">{s.notes}</pre>
        </div>
      )}

      {/* Transfers */}
      {s.transfers.length > 0 && (
        <div>
          <h2 className="text-sm font-medium">Settle up</h2>
          <p className="text-xs text-muted-foreground">The fewest payments that square everyone up. Display only – no money moves through PokerRoom.</p>
          <ul className="mt-3 space-y-2" data-testid="transfers">
            {s.transfers.map((t, i) => (
              <li key={i} className="flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-sm">
                <span className="flex items-center gap-2">
                  <strong>{t.fromName}</strong>
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                  <strong>{t.toName}</strong>
                </span>
                <span className="tabular font-semibold">{fmt(t.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap gap-2 border-t border-border pt-5">
        <Button
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard?.writeText(settlementText(detail)).catch(() => {});
            setCopied(true);
            toast('Summary copied', 'success');
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check /> : <Copy />} Copy summary
        </Button>
        <Button variant="secondary" onClick={() => downloadWithAuth(`/api/sessions/${detail.sessionId}/settlement.csv`, token, `settlement-${detail.roomCode}.csv`).catch(() => toast('Download failed', 'error'))}>
          <Download /> CSV
        </Button>
        <Button
          variant="secondary"
          onClick={() => saveBlob(new Blob([JSON.stringify({ session: detail.roomName, startedAt: detail.startedAt, endedAt: detail.endedAt, settlement: s }, null, 2)], { type: 'application/json' }), `settlement-${detail.roomCode}.json`)}
        >
          <FileJson /> JSON
        </Button>
        <Button variant="secondary" asChild>
          <Link href={`/sessions/${detail.sessionId}`}>
            <History /> Session history
          </Link>
        </Button>
        <div className="flex-1" />
        <Button variant="ghost" asChild>
          <Link href="/">
            <Home /> Dashboard
          </Link>
        </Button>
        <Button
          onClick={() => {
            try {
              sessionStorage.setItem(PREFILL_KEY, JSON.stringify(detail.config));
            } catch {
              /* ignore */
            }
            router.push('/create');
          }}
        >
          <Plus /> New game
        </Button>
      </div>
    </div>
  );
}
