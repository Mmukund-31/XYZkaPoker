'use client';

import { type SessionDetail, formatChips } from '@pokerroom/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { use, useEffect, useState } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { FullScreenMessage, Spinner } from '@/components/common';
import { NameGate } from '@/components/NameGate';
import { PlayingCard } from '@/components/PlayingCard';
import { SettlementView } from '@/components/Settlement';
import { api } from '@/lib/api';
import { useIdentity } from '@/lib/identity';

export default function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { identity, ready } = useIdentity();
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!identity) return;
    api<SessionDetail>(`/api/sessions/${id}`, { token: identity.token })
      .then(setDetail)
      .catch((e) => setError((e as Error).message));
  }, [identity, id]);

  if (!ready) return null;
  if (!identity)
    return (
      <main className="grid min-h-dvh place-items-center px-6">
        <NameGate />
      </main>
    );
  if (error) return <FullScreenMessage title="Can’t open this session">{error}</FullScreenMessage>;
  if (!detail)
    return (
      <div className="grid min-h-dvh place-items-center text-muted-foreground">
        <Spinner />
      </div>
    );

  const name = (uid: string) => detail.names[uid] ?? 'Player';

  return (
    <main className="min-h-dvh pb-16">
      <AppHeader />
      <div className="container max-w-3xl">
        <Link href="/" className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Dashboard
        </Link>
        <div className="mt-4">
          {detail.settlement ? (
            <SettlementView detail={detail} token={identity.token} meId={identity.id} />
          ) : (
            <div>
              <h1 className="text-2xl font-semibold">{detail.roomName}</h1>
              <p className="mt-1 text-sm text-muted-foreground">This session is still in progress.</p>
              <Link href={`/room/${detail.roomCode}`} className="mt-3 inline-block text-sm text-primary">
                Go to the table →
              </Link>
            </div>
          )}
        </div>

        <section className="mt-10">
          <h2 className="text-sm font-medium">Hand history</h2>
          <p className="text-xs text-muted-foreground">{detail.hands.length} hands · cards shown only when revealed at showdown</p>
          <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border" data-testid="hand-history">
            {detail.hands.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">No hands were played.</li>}
            {[...detail.hands].reverse().map((h) => (
              <li key={h.handNumber} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <span className="tabular w-10 text-xs text-muted-foreground">#{h.handNumber}</span>
                  <div className="flex gap-1">
                    {h.board.length ? h.board.map((c) => <PlayingCard key={c} card={c} size="xs" animate={false} />) : <span className="text-xs text-muted-foreground">No board</span>}
                  </div>
                </div>
                <div className="text-right text-xs">
                  {h.status === 'VOIDED' ? (
                    <span className="text-muted-foreground">Voided – bets returned</span>
                  ) : h.result ? (
                    Object.entries(h.result.winnings).map(([uid, amt]) => {
                      const shown = h.result!.shown.find((s) => s.playerId === uid);
                      return (
                        <div key={uid}>
                          <strong>{name(uid)}</strong> won <span className="tabular text-win">{formatChips(amt)}</span>
                          {shown && <span className="text-muted-foreground"> · {shown.handLabel}</span>}
                        </div>
                      );
                    })
                  ) : (
                    <span className="text-muted-foreground">In progress</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
