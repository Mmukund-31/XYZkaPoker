'use client';

import { type RoomStatePayload, formatChips } from '@pokerroom/shared';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Coffee,
  Copy,
  Flag,
  LogOut,
  Menu,
  Pause,
  Play,
  RefreshCcw,
  ScrollText,
  SlidersHorizontal,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Logo, Spinner } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown';
import { Input, Label } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import type { ConnStatus } from '@/lib/useRoom';
import { cn, formatDuration, uuid } from '@/lib/utils';
import { ActionBar } from './ActionBar';
import { PokerTable } from './PokerTable';

type Send = <T = unknown>(event: string, data?: Record<string, unknown>) => Promise<T>;

export function TableScreen({
  payload,
  send,
  act,
  conn,
  serverNow,
}: {
  payload: RoomStatePayload;
  send: Send;
  act: (action: string, amount?: number) => Promise<unknown>;
  conn: ConnStatus;
  serverNow: () => number;
}) {
  const { state, me } = payload;
  const toast = useToast();
  const router = useRouter();
  const [endOpen, setEndOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [blindsOpen, setBlindsOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const mySeat = state.seats.find((s) => s.userId === me.userId);
  const hand = state.hand;
  const s = state.session;
  const players = state.seats.filter((x) => x.stack > 0 || x.inHand).length;

  async function run(key: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok, 'success');
      return true;
    } catch (e) {
      toast((e as { message?: string }).message ?? 'Something went wrong', 'error');
      return false;
    } finally {
      setBusy(null);
    }
  }

  const rebuy = () =>
    run('rebuy', async () => {
      const r = await send<{ pending: boolean }>('game:rebuy', { actionId: uuid() });
      toast(r.pending ? 'Rebuy will be added after this hand' : `Rebuy of ${formatChips(state.config.buyIn)} added`, 'success');
    });
  const sitIn = () => run('sitin', () => send('room:sitOut', { sittingOut: false }));

  // Session duration reminder
  const elapsed = s ? serverNow() - s.startedAt : 0;
  const overTime = state.config.durationMinutes ? elapsed > state.config.durationMinutes * 60_000 : false;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {/* Top bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <Logo compact />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold leading-tight">{state.name}</div>
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="tabular">
                {formatChips(hand?.smallBlind ?? state.config.smallBlind)}/{formatChips(hand?.bigBlind ?? state.config.bigBlind)}
              </span>
              {hand && <span className="tabular">· Hand #{hand.handNumber}</span>}
              <span className="hidden items-center gap-1 sm:inline-flex">
                · <Users className="h-3 w-3" /> {players}
              </span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <span
            className={cn('mr-1 hidden items-center gap-1.5 rounded-full px-2 py-1 text-[11px] sm:inline-flex', conn === 'connected' ? 'text-muted-foreground' : 'bg-loss/10 text-loss')}
            title={conn}
          >
            {conn === 'connected' ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            {conn === 'connected' ? 'Live' : 'Reconnecting'}
          </span>
          <Button variant="ghost" size="icon" aria-label="Hand log" onClick={() => setLogOpen(true)}>
            <ScrollText />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Menu" data-testid="table-menu">
                <Menu />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => navigator.clipboard?.writeText(`${window.location.origin}/room/${state.code}`).then(() => toast('Invite link copied', 'success'))}>
                <Copy /> Copy invite link
              </DropdownMenuItem>
              {mySeat && (
                <>
                  {me.canRebuy && (
                    <DropdownMenuItem onSelect={() => void rebuy()} data-testid="menu-rebuy">
                      <RefreshCcw /> Rebuy {formatChips(state.config.buyIn)}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void run('sit', () => send('room:sitOut', { sittingOut: !mySeat.sittingOut }))}>
                    <Coffee /> {mySeat.sittingOut ? 'Sit back in' : 'Sit out next hand'}
                  </DropdownMenuItem>
                  <DropdownMenuItem destructive onSelect={() => setLeaveOpen(true)}>
                    <LogOut /> Leave table
                  </DropdownMenuItem>
                </>
              )}
              {me.isAdmin && state.status !== 'ENDING' && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Host controls</DropdownMenuLabel>
                  {state.status === 'PAUSED' ? (
                    <>
                      <DropdownMenuItem onSelect={() => void run('resume', () => send('admin:resume'))}>
                        <Play /> Resume game
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setBlindsOpen(true)}>
                        <SlidersHorizontal /> Change blinds
                      </DropdownMenuItem>
                    </>
                  ) : (
                    <DropdownMenuItem onSelect={() => void run('pause', () => send('admin:pause'))}>
                      <Pause /> Pause after this hand
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem destructive onSelect={() => setEndOpen(true)} data-testid="menu-end-game">
                    <Flag /> End game
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Status banner */}
      <StatusBanner payload={payload} serverNow={serverNow} overTime={overTime} conn={conn} />

      {/* Table */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-2 py-2 sm:px-6">
        <PokerTable payload={payload} serverNow={serverNow} />
      </div>

      {/* Player area */}
      <div className="shrink-0 border-t border-border/60 bg-background/80 backdrop-blur">
        <ActionBar payload={payload} act={act} onRebuy={() => void rebuy()} onSitIn={() => void sitIn()} />
      </div>

      {/* End game */}
      <Dialog open={endOpen} onOpenChange={setEndOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>End this game?</DialogTitle>
            <DialogDescription>
              The session will be closed for everyone. No new hands or rebuys will be allowed, every player’s chips are counted, and the final settlement is calculated and saved. This can’t be undone.
            </DialogDescription>
          </DialogHeader>
          {hand && hand.stage !== 'COMPLETE' && (
            <p className="rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground">
              A hand is in progress. <strong className="text-foreground">End after this hand</strong> lets it finish normally. <strong className="text-foreground">End now</strong> cancels the hand and returns every bet.
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEndOpen(false)}>
              Keep playing
            </Button>
            {hand && hand.stage !== 'COMPLETE' && (
              <Button variant="secondary" disabled={!!busy} onClick={() => run('endnow', () => send('admin:end', { force: true })).then((ok) => ok && setEndOpen(false))}>
                End now
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={!!busy}
              data-testid="confirm-end-game"
              onClick={() => run('end', () => send('admin:end', { force: false })).then((ok) => ok && setEndOpen(false))}
            >
              {busy === 'end' ? <Spinner /> : hand && hand.stage !== 'COMPLETE' ? 'End after this hand' : 'End game'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Leave */}
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave the table?</DialogTitle>
            <DialogDescription>
              {mySeat?.inHand && !mySeat.folded && hand?.stage !== 'COMPLETE'
                ? 'You’ll fold when it’s your turn and leave after this hand. '
                : ''}
              Your {formatChips(mySeat?.stack ?? 0)} chips are banked and count toward your final result. You can come back later with a new buy-in.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLeaveOpen(false)}>
              Stay
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                run('leave', async () => {
                  await send('room:leave');
                  router.push('/');
                })
              }
            >
              Leave table
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BlindsDialog open={blindsOpen} onOpenChange={setBlindsOpen} payload={payload} send={send} />
      <HandLog open={logOpen} onOpenChange={setLogOpen} payload={payload} elapsed={elapsed} />
    </div>
  );
}

function StatusBanner({ payload, serverNow, overTime, conn }: { payload: RoomStatePayload; serverNow: () => number; overTime: boolean; conn: ConnStatus }) {
  const { state } = payload;
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(id);
  }, []);
  const s = state.session;
  const hand = state.hand;
  const handRunning = hand && hand.stage !== 'COMPLETE';
  let text: string | null = null;
  let tone: 'info' | 'warn' = 'info';
  if (conn !== 'connected') {
    text = 'Connection lost – reconnecting… your seat is safe.';
    tone = 'warn';
  } else if (state.status === 'ENDING') text = 'The host ended the game. Settling after this hand…';
  else if (state.status === 'PAUSED') text = handRunning ? 'Game will pause after this hand' : 'Game paused by the host';
  else if (!handRunning && s?.nextHandAt) {
    const secs = Math.max(0, Math.ceil((s.nextHandAt - serverNow()) / 1000));
    text = secs > 0 ? `Next hand in ${secs}…` : 'Dealing…';
  } else if (!handRunning && !s?.nextHandAt && state.status === 'ACTIVE') text = 'Waiting for at least two active players…';
  else if (overTime) {
    text = 'Planned game time is up – the host can end the game from the menu.';
    tone = 'warn';
  }
  return (
    <AnimatePresence>
      {text && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className={cn('shrink-0 overflow-hidden text-center text-xs', tone === 'warn' ? 'bg-loss/10 text-loss' : 'bg-surface text-muted-foreground')}
          data-testid="status-banner"
        >
          <div className="px-4 py-1.5">{text}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function BlindsDialog({ open, onOpenChange, payload, send }: { open: boolean; onOpenChange: (o: boolean) => void; payload: RoomStatePayload; send: Send }) {
  const toast = useToast();
  const [sb, setSb] = useState(payload.state.config.smallBlind);
  const [bb, setBb] = useState(payload.state.config.bigBlind);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change blinds</DialogTitle>
          <DialogDescription>New blinds apply from the next hand.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="nsb">Small blind</Label>
            <Input id="nsb" type="number" min={1} value={sb} onChange={(e) => setSb(Math.floor(Number(e.target.value)))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nbb">Big blind</Label>
            <Input id="nbb" type="number" min={1} value={bb} onChange={(e) => setBb(Math.floor(Number(e.target.value)))} />
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={!(sb >= 1 && bb >= sb)}
            onClick={async () => {
              try {
                await send('admin:blinds', { smallBlind: sb, bigBlind: bb });
                toast('Blinds updated', 'success');
                onOpenChange(false);
              } catch (e) {
                toast((e as { message?: string }).message ?? 'Failed', 'error');
              }
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HandLog({ open, onOpenChange, payload, elapsed }: { open: boolean; onOpenChange: (o: boolean) => void; payload: RoomStatePayload; elapsed: number }) {
  const { state } = payload;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="right" className="flex flex-col">
        <DialogHeader>
          <DialogTitle>Table</DialogTitle>
          <DialogDescription>
            {state.session ? `${state.session.handsPlayed} hands · ${formatDuration(elapsed)}` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">Chip counts</div>
          <ul className="divide-y divide-border rounded-xl border border-border text-sm">
            {[...state.accounts]
              .sort((a, b) => b.chips - b.totalBuyIns - (a.chips - a.totalBuyIns))
              .map((a) => {
                const net = a.chips - a.totalBuyIns;
                return (
                  <li key={a.userId} className="flex items-center justify-between px-3 py-2">
                    <span className="truncate">
                      {a.name}
                      {a.cashedOut && <span className="ml-1 text-xs text-muted-foreground">(left)</span>}
                    </span>
                    <span className="tabular text-xs text-muted-foreground">
                      {formatChips(a.chips)} <span className={cn('ml-1 font-semibold', net > 0 ? 'text-win' : net < 0 ? 'text-loss' : '')}>{formatChips(net, { signed: true })}</span>
                    </span>
                  </li>
                );
              })}
          </ul>
        </div>
        <div className="mt-4 min-h-0 flex-1 space-y-1 overflow-y-auto">
          <div className="text-xs font-medium text-muted-foreground">Hand log</div>
          <ul className="space-y-1 text-xs" data-testid="hand-log">
            {[...state.log].reverse().map((l) => (
              <li key={l.seq} className={cn('rounded-md px-2 py-1', l.text.startsWith('Hand #') ? 'mt-2 bg-surface-2 font-medium' : 'text-muted-foreground')}>
                {l.text}
              </li>
            ))}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  );
}
