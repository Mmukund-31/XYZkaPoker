'use client';

import { type PublicSeat, formatChips } from '@pokerroom/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Avatar } from '@/components/common';
import { PlayingCard } from '@/components/PlayingCard';
import { cn } from '@/lib/utils';

const ACTION_LABEL: Record<string, string> = {
  fold: 'Fold',
  check: 'Check',
  call: 'Call',
  bet: 'Bet',
  raise: 'Raise',
  allIn: 'All-in',
  sb: 'SB',
  bb: 'BB',
};

export function TurnBar({ deadline, total, serverNow }: { deadline: number; total: number; serverNow: () => number }) {
  const [left, setLeft] = useState(() => Math.max(0, deadline - serverNow()));
  useEffect(() => {
    const id = setInterval(() => setLeft(Math.max(0, deadline - serverNow())), 200);
    return () => clearInterval(id);
  }, [deadline, serverNow]);
  const pct = Math.min(100, (left / total) * 100);
  return (
    <div className="absolute inset-x-2 -bottom-[3px] h-[3px] overflow-hidden rounded-full bg-white/10" role="timer" aria-label={`${Math.ceil(left / 1000)} seconds left`}>
      <div className={cn('h-full rounded-full transition-[width] duration-200 ease-linear', pct < 25 ? 'bg-loss' : 'bg-primary')} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Seat({
  seat,
  isMe,
  acting,
  deadline,
  turnTotalMs,
  serverNow,
  showCardBacks,
  won,
  winLabel,
  compact,
}: {
  seat: PublicSeat;
  isMe: boolean;
  acting: boolean;
  deadline: number | null;
  turnTotalMs: number;
  serverNow: () => number;
  showCardBacks: boolean;
  won: number;
  winLabel?: string;
  compact: boolean;
}) {
  const status = seat.folded
    ? 'Folded'
    : seat.allIn
      ? 'All-in'
      : seat.sittingOut
        ? seat.connected
          ? 'Sitting out'
          : 'Away'
        : seat.lastAction
          ? ACTION_LABEL[seat.lastAction.action]
          : null;

  return (
    <div className={cn('relative flex flex-col items-center', seat.folded && 'opacity-60')} data-testid={`seat-${seat.name}`}>
      {/* Cards above the panel */}
      <div className={cn('flex h-[34px] items-end sm:h-[44px]', compact && 'h-[28px]')}>
        {seat.shownCards && !(isMe && compact) ? (
          <div className={cn('flex', compact ? '-space-x-1' : '-space-x-2')}>
            {seat.shownCards.map((c, i) => (
              <PlayingCard key={c} card={c} size={compact ? 'xs' : 'sm'} delay={i * 0.06} />
            ))}
          </div>
        ) : showCardBacks && !isMe ? (
          <div className="flex -space-x-3">
            <PlayingCard faceDown size="xs" className="-rotate-6 sm:h-10 sm:w-7" />
            <PlayingCard faceDown size="xs" delay={0.05} className="rotate-6 sm:h-10 sm:w-7" />
          </div>
        ) : null}
      </div>

      <motion.div
        layout
        className={cn(
          'relative -mt-1 flex items-center gap-2 rounded-2xl border bg-surface/95 py-1.5 pl-1.5 pr-3 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.7)] backdrop-blur',
          compact ? 'min-w-[84px]' : 'min-w-[108px] sm:min-w-[128px]',
          acting ? 'border-primary/70 shadow-[0_0_0_3px_hsl(var(--primary)/0.18),0_8px_24px_-8px_rgba(0,0,0,0.7)]' : 'border-border',
          won > 0 && 'border-gold/80 shadow-[0_0_0_3px_hsl(var(--gold)/0.22),0_8px_24px_-8px_rgba(0,0,0,0.7)]',
          isMe && !acting && won === 0 && 'border-white/20',
        )}
      >
        <div className="relative">
          <Avatar name={seat.name} seed={seat.avatarSeed} size={compact ? 26 : 32} dim={!seat.connected} />
          {!seat.connected && (
            <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-background ring-1 ring-border">
              <WifiOff className="h-2.5 w-2.5 text-muted-foreground" />
            </span>
          )}
        </div>
        <div className="min-w-0 leading-tight">
          <div className={cn('truncate font-medium', compact ? 'max-w-[58px] text-[11px]' : 'max-w-[72px] text-xs sm:max-w-[96px] sm:text-[13px]')}>
            {isMe ? 'You' : seat.name}
          </div>
          <div className={cn('tabular font-semibold text-foreground/90', compact ? 'text-[11px]' : 'text-xs sm:text-[13px]')} data-testid="seat-stack">
            {formatChips(seat.stack)}
          </div>
        </div>
        {acting && deadline && <TurnBar deadline={deadline} total={turnTotalMs} serverNow={serverNow} />}
      </motion.div>

      <div className="mt-1 h-4">
        <AnimatePresence mode="wait">
          {status && (
            <motion.span
              key={status}
              initial={{ opacity: 0, y: -3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className={cn(
                'rounded-full px-1.5 py-px text-[10px] font-medium uppercase tracking-wide',
                status === 'All-in' ? 'bg-gold/15 text-gold' : status === 'Folded' || status === 'Away' || status === 'Sitting out' ? 'text-muted-foreground' : 'bg-white/5 text-foreground/80',
              )}
            >
              {status}
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {won > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.9 }}
            animate={{ opacity: 1, y: -8, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 20 }}
            className="pointer-events-none absolute -top-5 z-20 whitespace-nowrap rounded-full bg-gold px-2 py-0.5 text-xs font-bold text-black shadow-lg"
          >
            +{formatChips(won)}
            {winLabel && !compact && <span className="ml-1 font-medium opacity-70">{winLabel}</span>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function EmptySeat({ compact }: { compact: boolean }) {
  return (
    <div className={cn('grid place-items-center rounded-full border border-dashed border-white/10 text-[10px] text-white/25', compact ? 'h-9 w-9' : 'h-11 w-11')}>
      Open
    </div>
  );
}
