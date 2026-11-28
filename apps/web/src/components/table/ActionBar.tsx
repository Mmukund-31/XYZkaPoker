'use client';

import { type RoomStatePayload, formatChips } from '@pokerroom/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronLeft } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Spinner } from '@/components/common';
import { PlayingCard } from '@/components/PlayingCard';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/controls';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

type Act = (action: string, amount?: number) => Promise<unknown>;

export function ActionBar({
  payload,
  act,
  onRebuy,
  onSitIn,
}: {
  payload: RoomStatePayload;
  act: Act;
  onRebuy: () => void;
  onSitIn: () => void;
}) {
  const { state, me } = payload;
  const toast = useToast();
  const legal = me.legal;
  const hand = state.hand;
  const mySeat = state.seats.find((s) => s.userId === me.userId);
  const [sizing, setSizing] = useState(false);
  const [amount, setAmount] = useState(0);
  const [pending, setPending] = useState<string | null>(null);

  // Reset sizing whenever a new decision is presented.
  const decisionKey = `${hand?.handNumber}-${state.version}-${!!legal}`;
  useEffect(() => {
    if (legal) setAmount(legal.minTo);
    if (!legal) setSizing(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hand?.handNumber, !!legal, legal?.minTo]);
  useEffect(() => setPending(null), [decisionKey]);

  const presets = useMemo(() => {
    if (!legal || !hand) return [];
    const pot = hand.potTotal;
    const callAmt = legal.callAmount;
    const base = hand.currentBet;
    const mk = (f: number) => Math.round(base + f * (pot + callAmt));
    const list: { label: string; to: number }[] = [
      { label: 'Min', to: legal.minTo },
      { label: '½ pot', to: mk(0.5) },
      { label: '¾ pot', to: mk(0.75) },
      { label: 'Pot', to: mk(1) },
    ];
    return list.map((p) => ({ ...p, to: Math.min(legal.maxTo, Math.max(legal.minTo, p.to)) }));
  }, [legal, hand]);

  async function send(action: string, value?: number) {
    setPending(action);
    try {
      await act(action, value);
      setSizing(false);
    } catch (e) {
      setPending(null);
      const err = e as { code?: string; message?: string };
      if (err.code !== 'STALE') toast(err.message ?? 'Action failed', 'error');
    }
  }

  const holeCards = me.holeCards;
  const inHand = !!mySeat?.inHand && !!hand && hand.stage !== 'COMPLETE' && !mySeat.folded;
  const actingName = hand?.actingUserId ? state.seats.find((s) => s.userId === hand.actingUserId)?.name : null;
  const aggressive = legal && (legal.canBet || legal.canRaise);
  const isAllInSize = legal && amount >= legal.maxTo;

  return (
    <div className="relative mx-auto w-full max-w-3xl px-3 pb-[max(env(safe-area-inset-bottom),12px)] pt-2">
      <div className="flex items-end gap-3">
        {/* My cards */}
        <div className="flex shrink-0 -space-x-3 sm:-space-x-2" data-testid="my-cards">
          {holeCards.length === 2 ? (
            holeCards.map((c, i) => (
              <PlayingCard
                key={`${me.handNumber}-${c}`}
                card={c}
                size="lg"
                delay={0.1 + i * 0.12}
                dim={!!mySeat?.folded}
                className={cn(i === 0 ? '-rotate-3' : 'rotate-3')}
              />
            ))
          ) : (
            <div className="flex -space-x-3 opacity-25">
              <div className="h-[92px] w-16 rounded-lg border border-dashed border-white/20 sm:h-[104px] sm:w-[72px]" />
              <div className="h-[92px] w-16 rounded-lg border border-dashed border-white/20 sm:h-[104px] sm:w-[72px]" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="mb-2 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Stack <span className="tabular font-semibold text-foreground">{formatChips(me.stack)}</span>
            </span>
            {legal?.canCall && (
              <span>
                To call <span className="tabular font-semibold text-foreground">{formatChips(legal.callAmount)}</span>
              </span>
            )}
          </div>

          {legal ? (
            <AnimatePresence mode="wait" initial={false}>
              {!sizing ? (
                <motion.div key="actions" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="grid grid-cols-3 gap-2" data-testid="action-buttons">
                  <Button variant="secondary" size="lg" disabled={!!pending} onClick={() => send('fold')} className="hover:border-loss/40 hover:text-loss">
                    {pending === 'fold' ? <Spinner /> : 'Fold'}
                  </Button>
                  {legal.canCheck ? (
                    <Button variant="secondary" size="lg" disabled={!!pending} onClick={() => send('check')}>
                      {pending === 'check' ? <Spinner /> : 'Check'}
                    </Button>
                  ) : (
                    <Button variant="secondary" size="lg" disabled={!!pending} onClick={() => send('call')} className="tabular">
                      {pending === 'call' ? <Spinner /> : legal.callAmount >= me.stack ? `All-in ${formatChips(legal.callAmount)}` : `Call ${formatChips(legal.callAmount)}`}
                    </Button>
                  )}
                  {aggressive ? (
                    <Button size="lg" disabled={!!pending} onClick={() => setSizing(true)}>
                      {legal.canBet ? 'Bet' : 'Raise'}
                    </Button>
                  ) : legal.canAllIn && !legal.canCall ? (
                    <Button size="lg" disabled={!!pending} onClick={() => send('allIn')}>
                      All-in
                    </Button>
                  ) : (
                    <Button size="lg" disabled>
                      {hand && hand.currentBet > 0 ? 'Raise' : 'Bet'}
                    </Button>
                  )}
                </motion.div>
              ) : (
                <motion.div key="sizing" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="space-y-2.5" data-testid="bet-sizing">
                  <div className="flex gap-1.5">
                    {presets.map((p) => (
                      <button
                        key={p.label}
                        onClick={() => setAmount(p.to)}
                        className={cn(
                          'flex-1 rounded-md border border-border bg-surface py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground',
                          amount === p.to && 'border-primary/50 text-foreground',
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                    <button
                      onClick={() => setAmount(legal.maxTo)}
                      className={cn(
                        'flex-1 rounded-md border border-border bg-surface py-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground',
                        isAllInSize && 'border-gold/50 text-gold',
                      )}
                    >
                      All-in
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="tabular text-[10px] text-muted-foreground">{formatChips(legal.minTo)}</span>
                    <Slider min={legal.minTo} max={legal.maxTo} step={1} value={[amount]} onValueChange={(v) => setAmount(v[0] ?? legal.minTo)} />
                    <span className="tabular text-[10px] text-muted-foreground">{formatChips(legal.maxTo)}</span>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="ghost" size="lg" className="px-3" onClick={() => setSizing(false)} aria-label="Back">
                      <ChevronLeft />
                    </Button>
                    <input
                      type="number"
                      inputMode="numeric"
                      aria-label="Raise to amount"
                      min={legal.minTo}
                      max={legal.maxTo}
                      value={amount}
                      onChange={(e) => setAmount(Math.floor(Number(e.target.value) || 0))}
                      className="tabular h-12 w-24 rounded-lg border border-input bg-surface px-3 text-center text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    />
                    <Button
                      size="lg"
                      className="flex-1 tabular"
                      disabled={!!pending || amount < legal.minTo || amount > legal.maxTo}
                      onClick={() => (isAllInSize ? send('allIn') : send(legal.canBet ? 'bet' : 'raise', amount))}
                    >
                      {pending ? <Spinner /> : isAllInSize ? `All-in ${formatChips(legal.maxTo)}` : `${legal.canBet ? 'Bet' : 'Raise to'} ${formatChips(amount)}`}
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          ) : (
            <div className="flex h-12 items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 text-sm text-muted-foreground">
              {mySeat?.sittingOut ? (
                <>
                  <span>{mySeat.stack === 0 ? 'You’re out of chips' : 'You’re sitting out'}</span>
                  {mySeat.stack === 0 && me.canRebuy ? (
                    <Button size="sm" onClick={onRebuy}>
                      Rebuy {formatChips(state.config.buyIn)}
                    </Button>
                  ) : mySeat.stack > 0 ? (
                    <Button size="sm" variant="light" onClick={onSitIn}>
                      Sit back in
                    </Button>
                  ) : null}
                </>
              ) : mySeat && mySeat.stack === 0 && !inHand ? (
                <>
                  <span>You’re out of chips</span>
                  {me.canRebuy && (
                    <Button size="sm" onClick={onRebuy}>
                      Rebuy {formatChips(state.config.buyIn)}
                    </Button>
                  )}
                </>
              ) : inHand ? (
                <span className="truncate">{actingName ? `Waiting for ${actingName}…` : 'Dealing…'}</span>
              ) : mySeat?.folded && hand && hand.stage !== 'COMPLETE' ? (
                <span className="truncate">You folded{actingName ? ` · ${actingName} to act` : ''}</span>
              ) : !mySeat ? (
                <span>You’re watching</span>
              ) : (
                <span>{hand && hand.stage !== 'COMPLETE' ? 'You’ll be dealt in next hand' : 'Next hand starting…'}</span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
