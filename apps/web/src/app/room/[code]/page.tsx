'use client';

import type { RoomPreview, SessionDetail } from '@pokerroom/shared';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { FullScreenMessage, Logo, Spinner } from '@/components/common';
import { NameGate } from '@/components/NameGate';
import { Lobby } from '@/components/room/Lobby';
import { SettlementView } from '@/components/Settlement';
import { TableScreen } from '@/components/table/TableScreen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, api } from '@/lib/api';
import { useIdentity } from '@/lib/identity';
import { useRoom } from '@/lib/useRoom';

export default function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: rawCode } = use(params);
  const code = rawCode.toUpperCase();
  const { identity, ready } = useIdentity();
  const [preview, setPreview] = useState<RoomPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [password, setPassword] = useState<string | null>(null);

  useEffect(() => {
    if (!identity) return;
    api<RoomPreview>(`/api/rooms/${code}`, { token: identity.token })
      .then(setPreview)
      .catch((e) => setPreviewError(e instanceof ApiError && e.status === 404 ? 'This room doesn’t exist. Check the code or link.' : (e as Error).message));
  }, [identity, code]);

  if (!ready) return null;
  if (!identity) {
    return (
      <main className="min-h-dvh">
        <header className="container flex h-16 items-center">
          <Logo />
        </header>
        <div className="grid min-h-[calc(100dvh-8rem)] place-items-center px-6">
          <NameGate title="You’re invited to a poker game" subtitle="Choose a name to take your seat. This browser will remember you." />
        </div>
      </main>
    );
  }
  if (previewError)
    return (
      <FullScreenMessage title="Room not found">
        {previewError}
        <div className="mt-4">
          <Button asChild variant="secondary">
            <Link href="/">Back to dashboard</Link>
          </Button>
        </div>
      </FullScreenMessage>
    );
  if (!preview)
    return (
      <div className="grid min-h-dvh place-items-center text-muted-foreground">
        <Spinner />
      </div>
    );
  if (preview.hasPassword && !preview.isMember && password === null) {
    return <PasswordPrompt name={preview.name} onSubmit={setPassword} />;
  }
  return <RoomConnected code={code} token={identity.token} meId={identity.id} password={password} onBadPassword={() => setPassword(null)} />;
}

function PasswordPrompt({ name, onSubmit, error }: { name: string; onSubmit: (p: string) => void; error?: string }) {
  const [value, setValue] = useState('');
  return (
    <main className="grid min-h-dvh place-items-center px-6">
      <form
        className="w-full max-w-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onSubmit(value);
        }}
      >
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-surface-2 ring-1 ring-border">
          <Lock className="h-4 w-4" />
        </div>
        <h1 className="mt-4 text-xl font-semibold">{name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">This room is password protected.</p>
        <Input autoFocus type="password" className="mt-5" placeholder="Room password" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Room password" />
        {error && <p className="mt-2 text-sm text-loss">{error}</p>}
        <Button type="submit" size="lg" className="mt-3 w-full" disabled={!value}>
          Join table
        </Button>
      </form>
    </main>
  );
}

function RoomConnected({ code, token, meId, password, onBadPassword }: { code: string; token: string; meId: string; password: string | null; onBadPassword: () => void }) {
  const { payload, conn, joinError, ended, removed, send, act, serverNow } = useRoom(code, token, password);
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const settlementId = payload?.state.settlementSessionId ?? ended;

  useEffect(() => {
    if (!settlementId) return;
    let cancelled = false;
    const load = (attempt = 0) =>
      api<SessionDetail>(`/api/sessions/${settlementId}`, { token })
        .then((d) => !cancelled && setDetail(d))
        .catch(() => attempt < 5 && setTimeout(() => load(attempt + 1), 800));
    load();
    return () => {
      cancelled = true;
    };
  }, [settlementId, token]);

  useEffect(() => {
    if (joinError?.code === 'BAD_PASSWORD') onBadPassword();
  }, [joinError, onBadPassword]);

  if (removed) return <FullScreenMessage title="You were removed from this room">The host removed you from the lobby.</FullScreenMessage>;
  if (joinError && !payload) {
    const titles: Record<string, string> = {
      ROOM_FULL: 'The table is full',
      ROOM_ENDED: 'This game has ended',
      ROOM_ENDING: 'This game is ending',
      LATE_JOIN_DISABLED: 'The game has already started',
      FORBIDDEN: 'You can’t join this room',
      UNAUTHORIZED: 'Please sign in again',
    };
    return (
      <FullScreenMessage title={titles[joinError.code] ?? 'Couldn’t join'}>
        {joinError.message}
        <div className="mt-4">
          <Button asChild variant="secondary">
            <Link href="/">Back to dashboard</Link>
          </Button>
        </div>
      </FullScreenMessage>
    );
  }
  if (!payload)
    return (
      <div className="grid min-h-dvh place-items-center text-muted-foreground">
        <div className="flex flex-col items-center gap-3 text-sm">
          <Spinner />
          {conn === 'reconnecting' ? 'Connecting to the table…' : 'Joining…'}
        </div>
      </div>
    );

  const status = payload.state.status;
  if (status === 'ENDED') {
    if (!payload.state.settlementSessionId)
      return <FullScreenMessage title="Room closed">The host closed this room before the game started.</FullScreenMessage>;
    return (
      <main className="min-h-dvh pb-16">
        <header className="container flex h-16 items-center">
          <Logo />
        </header>
        <div className="container max-w-3xl">
          {detail ? (
            <SettlementView detail={detail} token={token} meId={meId} />
          ) : (
            <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
              <Spinner /> Calculating settlement…
            </div>
          )}
        </div>
      </main>
    );
  }
  if (status === 'LOBBY') return <Lobby payload={payload} send={send} />;
  return <TableScreen payload={payload} send={send} act={act} conn={conn} serverNow={serverNow} />;
}
