'use client';

import { type RoomStatePayload, formatChips, formatChipsAsCurrency } from '@pokerroom/shared';
import { motion } from 'framer-motion';
import { Check, Copy, Crown, LogOut, Pencil, Play, Share2, UserX, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Avatar, Logo, Spinner } from '@/components/common';
import { RoomConfigForm } from '@/components/RoomConfigForm';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

type Send = <T = unknown>(event: string, data?: Record<string, unknown>) => Promise<T>;

export function Lobby({ payload, send }: { payload: RoomStatePayload; send: Send }) {
  const { state, me } = payload;
  const toast = useToast();
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const members = state.members.filter((m) => m.status === 'JOINED' || m.status === 'SEATED');
  const meMember = members.find((m) => m.userId === me.userId);
  const inviteUrl = typeof window !== 'undefined' ? `${window.location.origin}/room/${state.code}` : '';
  const c = state.config;
  const enough = members.length >= c.minPlayers;
  const notReady = members.filter((m) => m.role !== 'ADMIN' && !m.ready).length;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast((e as { message?: string }).message ?? 'Something went wrong', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    await navigator.clipboard?.writeText(inviteUrl).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <main className="min-h-dvh pb-28">
      <header className="container flex h-16 items-center justify-between">
        <Logo />
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            run('leave', async () => {
              await send('room:leave');
              router.push('/');
            })
          }
        >
          <LogOut /> Leave
        </Button>
      </header>

      <div className="container max-w-2xl">
        <div className="mt-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full bg-primary" /> Lobby
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{state.name}</h1>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {[
            `Blinds ${formatChips(c.smallBlind)}/${formatChips(c.bigBlind)}`,
            `Buy-in ${formatChips(c.buyIn)} (${formatChipsAsCurrency(c.buyIn, c.currency)})`,
            c.allowRebuys ? (c.maxRebuys ? `Up to ${c.maxRebuys} rebuys` : 'Unlimited rebuys') : 'No rebuys',
            `${c.turnTimeSeconds}s turns`,
            ...(c.blindEscalation ? [`Blinds ×${c.blindEscalation.percent / 100} every ${c.blindEscalation.everyMinutes}m`] : []),
          ].map((t) => (
            <span key={t} className="rounded-full border border-border bg-surface px-2.5 py-1 text-muted-foreground">
              {t}
            </span>
          ))}
        </div>

        <section className="mt-6 rounded-2xl border border-border bg-surface p-5">
          <div className="text-xs text-muted-foreground">Invite friends</div>
          <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-mono text-2xl font-semibold tracking-[0.2em]" data-testid="room-code">
                {state.code}
              </div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">{inviteUrl}</div>
            </div>
            <div className="flex gap-2">
              <Button variant="light" onClick={copy} data-testid="copy-invite">
                {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy invite link'}
              </Button>
              {typeof navigator !== 'undefined' && 'share' in navigator && (
                <Button variant="secondary" size="icon" aria-label="Share" onClick={() => navigator.share({ title: state.name, url: inviteUrl }).catch(() => {})}>
                  <Share2 />
                </Button>
              )}
            </div>
          </div>
        </section>

        <section className="mt-6">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-medium">
              Players <span className="text-muted-foreground">{members.length}/{c.maxPlayers}</span>
            </h2>
            <span className="text-xs text-muted-foreground">Need at least {c.minPlayers}</span>
          </div>
          <ul className="mt-3 space-y-2" data-testid="lobby-players">
            {members
              .sort((a, b) => a.joinedAt - b.joinedAt)
              .map((m, i) => (
                <motion.li
                  key={m.userId}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.03 }}
                  className="flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="relative">
                      <Avatar name={m.name} seed={m.avatarSeed} size={36} dim={!m.connected} />
                      <span className={cn('absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-surface', m.connected ? 'bg-win' : 'bg-muted-foreground/50')} />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-medium">
                        {m.name}
                        {m.userId === me.userId && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                        {m.role === 'ADMIN' && <Crown className="h-3.5 w-3.5 text-gold" aria-label="Admin" />}
                      </div>
                      <div className="text-xs text-muted-foreground">{m.connected ? 'Online' : 'Offline'}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {m.role === 'ADMIN' ? (
                      <span className="text-xs text-muted-foreground">Host</span>
                    ) : m.ready ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-win/10 px-2 py-0.5 text-xs font-medium text-win">
                        <Check className="h-3 w-3" /> Ready
                      </span>
                    ) : (
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground">Not ready</span>
                    )}
                    {me.isAdmin && m.userId !== me.userId && (
                      <Button variant="ghost" size="icon" aria-label={`Remove ${m.name}`} onClick={() => run('remove' + m.userId, () => send('admin:remove', { userId: m.userId }))}>
                        <UserX />
                      </Button>
                    )}
                  </div>
                </motion.li>
              ))}
          </ul>
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 border-t border-border bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="container flex max-w-2xl items-center gap-3 py-3">
          {me.isAdmin ? (
            <>
              <Button variant="secondary" size="lg" onClick={() => setEditing(true)}>
                <Pencil /> Settings
              </Button>
              <Button size="lg" className="flex-1" disabled={!enough || busy === 'start'} onClick={() => run('start', () => send('admin:start'))} data-testid="start-game">
                {busy === 'start' ? <Spinner /> : <Play />}
                {enough ? (notReady ? `Start game (${notReady} not ready)` : 'Start game') : `Waiting for ${c.minPlayers - members.length} more`}
              </Button>
            </>
          ) : (
            <Button
              size="lg"
              className="flex-1"
              variant={meMember?.ready ? 'secondary' : 'default'}
              onClick={() => run('ready', () => send('room:ready', { ready: !meMember?.ready }))}
              data-testid="ready-toggle"
            >
              {meMember?.ready ? (
                <>
                  <X /> I’m not ready
                </>
              ) : (
                <>
                  <Check /> I’m ready
                </>
              )}
            </Button>
          )}
        </div>
        {!me.isAdmin && <p className="pb-3 text-center text-xs text-muted-foreground">Waiting for the host to start the game…</p>}
      </div>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Room settings</DialogTitle>
            <DialogDescription>Settings lock once the game starts.</DialogDescription>
          </DialogHeader>
          <RoomConfigForm
            initial={c}
            showPassword={false}
            submitLabel="Save settings"
            onSubmit={async ({ config }) => {
              await send('admin:config', { config });
              setEditing(false);
              toast('Settings saved', 'success');
            }}
          />
          <DialogFooter>
            <Button
              variant="ghost"
              className="text-loss"
              onClick={() =>
                run('close', async () => {
                  await send('admin:end', { force: false });
                  router.push('/');
                })
              }
            >
              Close this room
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
