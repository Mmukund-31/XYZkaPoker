'use client';

import type { IdentityResponse, MeResponse } from '@pokerroom/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiError, type StoredIdentity, api, loadIdentity, saveIdentity } from './api';

interface IdentityCtx {
  identity: StoredIdentity | null;
  ready: boolean;
  /** Claim a new name. Returns the one-time recovery code. */
  claim(name: string): Promise<string>;
  recover(name: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  /** One-time recovery code to show after claiming a name. */
  recoveryCode: string | null;
  clearRecoveryCode(): void;
}

const Ctx = createContext<IdentityCtx | null>(null);

export function IdentityProvider({ children }: { children: React.ReactNode }) {
  const [identity, setIdentity] = useState<StoredIdentity | null>(null);
  const [ready, setReady] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);

  useEffect(() => {
    const stored = loadIdentity();
    if (!stored) {
      setReady(true);
      return;
    }
    setIdentity(stored);
    setReady(true);
    // Validate in the background; drop the identity only if the server says it's unknown.
    api<MeResponse>('/api/me', { token: stored.token })
      .then((me) => {
        const next = { ...stored, name: me.name, avatarSeed: me.avatarSeed };
        saveIdentity(next);
        setIdentity(next);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) {
          saveIdentity(null);
          setIdentity(null);
        }
      });
  }, []);

  const claim = useCallback(async (name: string) => {
    const r = await api<IdentityResponse>('/api/identity', { body: { name } });
    const id = { id: r.id, name: r.name, avatarSeed: r.avatarSeed, token: r.token };
    saveIdentity(id);
    setIdentity(id);
    setRecoveryCode(r.recoveryCode ?? null);
    return r.recoveryCode ?? '';
  }, []);

  const recover = useCallback(async (name: string, recoveryCode: string) => {
    const r = await api<IdentityResponse>('/api/identity/recover', { body: { name, recoveryCode } });
    const id = { id: r.id, name: r.name, avatarSeed: r.avatarSeed, token: r.token };
    saveIdentity(id);
    setIdentity(id);
  }, []);

  const signOut = useCallback(async () => {
    const cur = loadIdentity();
    if (cur) await api('/api/identity/logout', { method: 'POST', body: {}, token: cur.token }).catch(() => {});
    saveIdentity(null);
    setIdentity(null);
  }, []);

  const clearRecoveryCode = useCallback(() => setRecoveryCode(null), []);
  const value = useMemo(
    () => ({ identity, ready, claim, recover, signOut, recoveryCode, clearRecoveryCode }),
    [identity, ready, claim, recover, signOut, recoveryCode, clearRecoveryCode],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useIdentity() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useIdentity outside IdentityProvider');
  return v;
}
