'use client';

import Link from 'next/link';
import { avatarHue, cn, initials } from '@/lib/utils';

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <Link href="/" className={cn('group inline-flex items-center gap-2.5', className)} aria-label="PokerRoom home">
      <span className="relative grid h-8 w-8 place-items-center rounded-lg bg-felt shadow-[inset_0_0_0_1px_hsl(0_0%_100%/0.08)]">
        <svg viewBox="0 0 24 24" className="h-4 w-4 text-white" fill="currentColor" aria-hidden>
          <path d="M12 2c-.4 0-.8.2-1 .5C9 5.3 4 9.3 4 13.3 4 15.9 6 18 8.5 18c1.1 0 2.1-.4 2.8-1.1-.2 1.6-.8 2.9-1.8 4.1h5c-1-1.2-1.6-2.5-1.8-4.1.7.7 1.7 1.1 2.8 1.1 2.5 0 4.5-2.1 4.5-4.7 0-4-5-8-7-10.8-.2-.3-.6-.5-1-.5z" />
        </svg>
      </span>
      {!compact && <span className="text-[15px] font-semibold tracking-tight">PokerRoom</span>}
    </Link>
  );
}

export function Avatar({ name, seed, size = 36, className, dim }: { name: string; seed: string; size?: number; className?: string; dim?: boolean }) {
  const hue = avatarHue(seed || name);
  return (
    <span
      className={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold text-white/90 ring-1 ring-white/10', dim && 'opacity-50', className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, size * 0.36),
        background: `linear-gradient(145deg, hsl(${hue} 28% 34%), hsl(${hue} 30% 22%))`,
      }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn('inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent', className)} aria-label="Loading" />;
}

export function FullScreenMessage({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <div className="max-w-sm text-center">
        <h1 className="text-lg font-semibold">{title}</h1>
        {children && <div className="mt-2 text-sm text-muted-foreground">{children}</div>}
      </div>
    </main>
  );
}
