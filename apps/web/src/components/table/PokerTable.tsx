'use client';

import { type RoomStatePayload, formatChips } from '@pokerroom/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { PlayingCard } from '@/components/PlayingCard';
import { cn } from '@/lib/utils';
import { EmptySeat, Seat } from './Seat';

function useIsCompact() {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return compact;
}

/** Position on an ellipse (percent coordinates); slot 0 is bottom-centre (the viewer). */
function ellipse(slot: number, n: number, rx: number, ry: number) {
  const a = ((90 + (slot * 360) / n) * Math.PI) / 180;
  return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) };
}

export function PokerTable({ payload, serverNow }: { payload: RoomStatePayload; serverNow: () => number }) {
  const { state, me } = payload;
  const compact = useIsCompact();
  const n = state.config.maxPlayers;
  const hand = state.hand;
  const mySeat = state.seats.find((s) => s.userId === me.userId)?.seat ?? 0;
  const bySeat = new Map(state.seats.map((s) => [s.seat, s]));
  const complete = hand?.stage === 'COMPLETE';
  const winnings = complete ? (hand?.result?.winnings ?? {}) : {};
  const shownLabel = new Map((hand?.result?.shown ?? []).map((s) => [s.userId, s.handLabel]));
  const turnTotal = state.config.turnTimeSeconds * 1000;
  // On phones the seat panels are ~27% of the width, so keep their centres within ±36%.
  const rx = compact ? 36 : 44;
  const ry = compact ? 44 : 41;

  const winnerText = (() => {
    if (!complete || !hand?.result) return null;
    const r = hand.result;
    const ids = Object.keys(r.winnings);
    if (!ids.length) return 'Hand voided';
    const name = (id: string) => (id === me.userId ? 'You' : (state.seats.find((s) => s.userId === id)?.name ?? 'Player'));
    const main = r.pots[0];
    const label = main?.handLabel;
    if (ids.length === 1) return `${name(ids[0]!)} ${ids[0] === me.userId ? 'win' : 'wins'} ${formatChips(r.winnings[ids[0]!]!)}${label ? ` · ${label}` : ''}`;
    return `${ids.map(name).join(' & ')} split${label ? ` · ${label}` : ''}`;
  })();

  return (
    <div className={cn('relative mx-auto w-full', compact ? 'aspect-[3/4] max-w-[420px]' : 'aspect-[16/9] max-w-[1000px]')}>
      {/* Felt */}
      <div className={cn('felt absolute rounded-[50%]', compact ? 'inset-x-[12%] inset-y-[10%]' : 'inset-x-[10%] inset-y-[13%]')} />
      <div className="pointer-events-none absolute left-1/2 top-[30%] -translate-x-1/2 select-none text-[10px] font-semibold uppercase tracking-[0.35em] text-white/[0.07] sm:text-xs">
        PokerRoom
      </div>

      {/* Board + pot */}
      <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 sm:gap-3">
        <div className="flex min-h-6 flex-wrap items-center justify-center gap-1.5">
          {hand && hand.potTotal > 0 && (
            <motion.div
              key={`pot-${hand.handNumber}`}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="rounded-full bg-black/35 px-3 py-1 text-xs font-semibold tabular text-white ring-1 ring-white/10 sm:text-sm"
              data-testid="pot-total"
            >
              Pot {formatChips(hand.potTotal)}
            </motion.div>
          )}
          {hand && !complete && hand.pots.length > 1 &&
            hand.pots.slice(1).map((p, i) => (
              <span key={i} className="rounded-full bg-black/25 px-2 py-0.5 text-[10px] tabular text-white/80 ring-1 ring-white/10 sm:text-xs">
                Side {i + 1}: {formatChips(p.amount)}
              </span>
            ))}
        </div>
        <div className="flex gap-1 sm:gap-1.5" data-testid="board">
          {[0, 1, 2, 3, 4].map((i) => {
            const card = hand?.board[i];
            return card ? (
              <PlayingCard key={`${hand!.handNumber}-${card}`} card={card} size={compact ? 'sm' : 'md'} delay={i < 3 ? i * 0.07 : 0} />
            ) : (
              <div key={`empty-${i}`} className={cn('rounded-lg border border-white/[0.06] bg-black/10', compact ? 'h-[52px] w-9' : 'h-[68px] w-12 sm:h-20 sm:w-14')} />
            );
          })}
        </div>
        <div className="h-6">
          <AnimatePresence>
            {winnerText && (
              <motion.div
                key={winnerText}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className={cn(
                  'truncate whitespace-nowrap rounded-full bg-gold/15 px-3 py-1 text-xs font-medium text-gold ring-1 ring-gold/30',
                  compact ? 'max-w-[64vw] text-[11px]' : 'max-w-[440px]',
                )}
                data-testid="hand-result"
              >
                {winnerText}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Seats */}
      {Array.from({ length: n }, (_, seatNo) => {
        const slot = (seatNo - mySeat + n) % n;
        const pos = ellipse(slot, n, rx, ry);
        const s = bySeat.get(seatNo);
        const bet = ellipse(slot, n, rx * 0.58, ry * 0.52);
        const btn = ellipse(slot + (compact ? 0.45 : 0.32), n, rx * (compact ? 0.5 : 0.66), ry * (compact ? 0.55 : 0.62));
        return (
          <div key={seatNo}>
            <div className="absolute z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: `${pos.x}%`, top: `${pos.y}%` }}>
              {s ? (
                <Seat
                  seat={s}
                  isMe={s.userId === me.userId}
                  acting={hand?.actingUserId === s.userId}
                  deadline={hand?.turnDeadline ?? null}
                  turnTotalMs={turnTotal}
                  serverNow={serverNow}
                  showCardBacks={!!hand && !complete && s.inHand && !s.folded}
                  won={winnings[s.userId] ?? 0}
                  winLabel={shownLabel.get(s.userId)}
                  compact={compact}
                />
              ) : state.status === 'LOBBY' || state.config.allowLateJoin ? (
                <EmptySeat compact={compact} />
              ) : null}
            </div>
            {/* Bet in front of the seat; flies to the pot when the street ends */}
            <AnimatePresence>
              {s && s.streetBet > 0 && (
                <motion.div
                  key={`bet-${s.userId}-${hand?.handNumber}-${hand?.stage}`}
                  initial={{ opacity: 0, scale: 0.6, left: `${pos.x}%`, top: `${pos.y}%` }}
                  animate={{ opacity: 1, scale: 1, left: `${bet.x}%`, top: `${bet.y}%` }}
                  exit={{ opacity: 0, scale: 0.7, left: '50%', top: '42%' }}
                  transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
                  className="absolute z-[5] flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full bg-black/45 py-0.5 pl-0.5 pr-2 text-[11px] font-semibold tabular text-white ring-1 ring-white/10 sm:text-xs"
                >
                  <span className="h-4 w-4 rounded-full border-2 border-dashed border-white/70 bg-primary shadow-inner" />
                  {formatChips(s.streetBet)}
                </motion.div>
              )}
            </AnimatePresence>
            {s?.isButton && hand && (
              <motion.div
                layoutId="dealer-button"
                className="absolute z-[6] grid h-5 w-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-[10px] font-bold text-black shadow-md sm:h-6 sm:w-6 sm:text-[11px]"
                style={{ left: `${btn.x}%`, top: `${btn.y}%` }}
                aria-label="Dealer button"
              >
                D
              </motion.div>
            )}
          </div>
        );
      })}
    </div>
  );
}
