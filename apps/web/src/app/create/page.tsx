'use client';

import { type RoomConfig, RoomConfigSchema } from '@pokerroom/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { NameGate } from '@/components/NameGate';
import { DEFAULT_CONFIG, RoomConfigForm } from '@/components/RoomConfigForm';
import { api } from '@/lib/api';
import { useIdentity } from '@/lib/identity';
import { PREFILL_KEY } from '@/lib/utils';



export default function CreatePage() {
  const { identity, ready } = useIdentity();
  const router = useRouter();
  const [initial, setInitial] = useState<RoomConfig | null>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(PREFILL_KEY);
      if (raw) {
        sessionStorage.removeItem(PREFILL_KEY);
        const p = RoomConfigSchema.safeParse(JSON.parse(raw));
        if (p.success) return setInitial(p.data);
      }
    } catch {
      /* ignore */
    }
    setInitial(DEFAULT_CONFIG);
  }, []);

  if (!ready || !initial) return null;
  if (!identity)
    return (
      <main className="grid min-h-dvh place-items-center px-6">
        <NameGate subtitle="Pick a name first, then set up your table." />
      </main>
    );

  return (
    <main className="min-h-dvh pb-16">
      <AppHeader />
      <div className="container max-w-xl">
        <Link href="/" className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">New game</h1>
        <p className="mt-1 text-sm text-muted-foreground">No-limit Texas Hold’em cash game. You’ll be the room admin.</p>
        <div className="mt-6">
          <RoomConfigForm
            initial={initial}
            submitLabel="Create room"
            onSubmit={async ({ config, password }) => {
              const r = await api<{ code: string }>('/api/rooms', { body: { config, ...(password ? { password } : {}) }, token: identity.token });
              router.push(`/room/${r.code}`);
            }}
          />
        </div>
      </div>
    </main>
  );
}
