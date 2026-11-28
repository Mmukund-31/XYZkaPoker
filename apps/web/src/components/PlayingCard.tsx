'use client';

import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

const SUIT_SYMBOL: Record<string, string> = { h: '♥', d: '♦', c: '♣', s: '♠' };
const SUIT_NAME: Record<string, string> = { h: 'hearts', d: 'diamonds', c: 'clubs', s: 'spades' };
const RANK_NAME: Record<string, string> = { T: '10', J: 'J', Q: 'Q', K: 'K', A: 'A' };

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZES: Record<CardSize, string> = {
  xs: 'w-6 h-8 text-[10px] rounded-[4px]',
  sm: 'w-9 h-[52px] text-xs rounded-md',
  md: 'w-12 h-[68px] text-sm rounded-lg sm:w-14 sm:h-20 sm:text-base',
  lg: 'w-16 h-[92px] text-lg rounded-lg sm:w-[72px] sm:h-[104px] sm:text-xl',
};

export function PlayingCard({
  card,
  size = 'md',
  faceDown = false,
  highlight = false,
  dim = false,
  className,
  delay = 0,
  animate = true,
}: {
  card?: string | null;
  size?: CardSize;
  faceDown?: boolean;
  highlight?: boolean;
  dim?: boolean;
  className?: string;
  delay?: number;
  animate?: boolean;
}) {
  const showBack = faceDown || !card;
  const rank = card ? (RANK_NAME[card[0]!] ?? card[0]) : '';
  const suit = card ? card[1]! : '';
  const red = suit === 'h' || suit === 'd';
  const label = card ? `${rank} of ${SUIT_NAME[suit]}` : 'Face-down card';

  return (
    <motion.div
      initial={animate ? { opacity: 0, y: -14, rotateY: showBack ? 0 : 90, scale: 0.92 } : false}
      animate={{ opacity: dim ? 0.45 : 1, y: 0, rotateY: 0, scale: 1 }}
      transition={{ duration: 0.32, delay, ease: [0.2, 0.8, 0.2, 1] }}
      role="img"
      aria-label={label}
      data-card={card ?? undefined}
      className={cn(
        'relative shrink-0 select-none overflow-hidden font-semibold shadow-[0_4px_14px_-4px_rgba(0,0,0,0.6)]',
        SIZES[size],
        showBack
          ? 'bg-[linear-gradient(135deg,#1c2a26_0%,#12201c_100%)] ring-1 ring-white/10'
          : 'bg-[#f7f6f2] ring-1 ring-black/5',
        highlight && 'ring-2 ring-gold shadow-[0_0_0_3px_hsl(var(--gold)/0.25),0_6px_18px_-4px_rgba(0,0,0,0.6)]',
        className,
      )}
      style={{ transformStyle: 'preserve-3d' }}
    >
      {showBack ? (
        <div className="absolute inset-[3px] rounded-[inherit] border border-white/[0.07] bg-[repeating-linear-gradient(45deg,transparent_0,transparent_4px,rgba(255,255,255,0.025)_4px,rgba(255,255,255,0.025)_8px)]" />
      ) : (
        <div className={cn('flex h-full flex-col justify-between p-[0.28em] leading-none', red ? 'text-[#c8323c]' : 'text-[#16181c]')}>
          <div className="flex flex-col items-start">
            <span className="tracking-tight">{rank}</span>
            <span className="-mt-[0.05em] text-[0.85em]">{SUIT_SYMBOL[suit]}</span>
          </div>
          <span className="self-end text-[1.6em] leading-[0.8] opacity-90">{SUIT_SYMBOL[suit]}</span>
        </div>
      )}
    </motion.div>
  );
}
