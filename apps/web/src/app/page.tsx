'use client';

import { type RoomSummary, formatChips } from '@pokerroom/shared';
import { motion } from 'framer-motion';
import { ArrowRight, ChevronRight, History, LogIn, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { Logo, Spinner } from '@/components/common';
import { NameGate } from '@/components/NameGate';
import { PlayingCard } from '@/components/PlayingCard';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useIdentity } from '@/lib/identity';
import { cn, extractRoomCode } from '@/lib/utils';

export default function HomePage() {
  const { identity, ready } = useIdentity();
  if (!ready) return null;
  return identity ? <Dashboard /> : <Welcome />;
}

function Welcome() {
  return (
    <main className="min-h-dvh">
      <header className="container flex h-16 items-center">
        <Logo />
      </header>
      <section className="container grid min-h-[calc(100dvh-8rem)] items-center gap-12 py-10 md:grid-cols-2">
        <div className="hidden md:block">
          <div className="relative mx-auto aspect-[4/3] max-w-md">
            <div className="felt absolute inset-[8%] rounded-[50%]" />
            <div className="absolute inset-0 flex items-center justify-center gap-2">
              {['As', 'Kh', 'Qd', 'Jc', 'Ts'].map((c, i) => (
                <PlayingCard key={c} card={c} size="md" delay={0.15 + i * 0.08} />
              ))}
            </div>
          </div>
          <p className="mx-auto mt-8 max-w-sm text-center text-sm text-muted-foreground">
            Private Texas Hold’em for your crew. Create a table, share the link, and play – with honest dealing and an exact settlement at the end.
          </p>
        </div>
        <div className="flex justify-center md:justify-start">
          <NameGate />
        </div>
      </section>
    </main>
  );
}

function Dashboard() {
  const { identity } = useIdentity();
  const router = useRouter();
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  useEffect(() => {
    if (!identity) return;
    api<RoomSummary[]>('/api/me/rooms', { token: identity.token })
      .then(setRooms)
      .catch(() => setRooms([]));
  }, [identity]);

  const live = rooms?.filter((r) => r.isActiveMember && r.status !== 'ENDED') ?? [];
  const recent = rooms?.filter((r) => !(r.isActiveMember && r.status !== 'ENDED')) ?? [];

  function join(e: React.FormEvent) {
    e.preventDefault();
    const code = extractRoomCode(joinCode);
    if (!code) return setJoinError('That doesn’t look like a room code or invite link');
    router.push(`/room/${code}`);
  }

  return (
    <main className="min-h-dvh pb-16">
      <AppHeader />
      <div className="container max-w-3xl">
        <motion.h1 initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-6 text-2xl font-semibold tracking-tight sm:text-3xl">
          Hey {identity?.name} <span className="text-muted-foreground">— ready to play?</span>
        </motion.h1>

        {live.length > 0 && (
          <div className="mt-6 space-y-2">
            {live.map((r) => (
              <Link
                key={r.code}
                href={`/room/${r.code}`}
                className="group flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/[0.07] px-5 py-4 transition-colors hover:bg-primary/[0.12]"
              >
                <div className="flex items-center gap-3">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
                  </span>
                  <div>
                    <div className="text-sm font-medium">Return to your game</div>
                    <div className="text-xs text-muted-foreground">
                      {r.name} · {r.status === 'LOBBY' ? 'In lobby' : r.status === 'PAUSED' ? 'Paused' : 'In progress'}
                    </div>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-primary transition-transform group-hover:translate-x-0.5" />
              </Link>
            ))}
          </div>
        )}

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Link
            href="/create"
            className="group relative overflow-hidden rounded-2xl border border-border bg-surface p-6 transition-colors hover:border-primary/40 hover:bg-surface-2"
          >
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Plus className="h-5 w-5" />
            </div>
            <div className="mt-5 text-lg font-semibold">Create new game</div>
            <div className="mt-1 text-sm text-muted-foreground">Set blinds and buy-in, then invite your friends.</div>
            <ChevronRight className="absolute right-5 top-6 h-5 w-5 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </Link>
          <form onSubmit={join} className="rounded-2xl border border-border bg-surface p-6">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-surface-2 text-foreground ring-1 ring-border">
              <LogIn className="h-5 w-5" />
            </div>
            <div className="mt-5 text-lg font-semibold">Join existing game</div>
            <div className="mt-3 flex gap-2">
              <Input
                aria-label="Room code or invite link"
                placeholder="Room code or link"
                value={joinCode}
                onChange={(e) => {
                  setJoinCode(e.target.value);
                  setJoinError(null);
                }}
                className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
              />
              <Button type="submit" variant="light" disabled={!joinCode.trim()}>
                Join
              </Button>
            </div>
            {joinError && <p className="mt-2 text-xs text-loss">{joinError}</p>}
          </form>
        </div>

        <section className="mt-10">
          <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <History className="h-4 w-4" /> Recent games
          </h2>
          <div className="mt-3 overflow-hidden rounded-2xl border border-border">
            {rooms === null ? (
              <div className="flex justify-center p-8 text-muted-foreground">
                <Spinner />
              </div>
            ) : recent.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No games yet. Your finished sessions will appear here.</div>
            ) : (
              <ul className="divide-y divide-border">
                {recent.map((r) => (
                  <li key={r.code}>
                    <Link
                      href={r.sessionId && r.status === 'ENDED' ? `/sessions/${r.sessionId}` : `/room/${r.code}`}
                      className="flex items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-surface"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{r.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {new Date(r.startedAt ?? r.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                          {r.sessionId ? ` · ${r.totalHands} hands` : ' · not started'}
                          {r.verified === false && <span className="text-loss"> · unverified</span>}
                        </div>
                      </div>
                      {r.myNet !== null ? (
                        <span className={cn('tabular text-sm font-semibold', r.myNet > 0 ? 'text-win' : r.myNet < 0 ? 'text-loss' : 'text-muted-foreground')}>
                          {formatChips(r.myNet, { signed: true })}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{r.status === 'ENDED' ? 'Closed' : 'Left'}</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
