'use client';

import { NAME_REGEX } from '@pokerroom/shared';
import { Check, Copy, KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Spinner } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api';
import { useIdentity } from '@/lib/identity';

/**
 * Frictionless identity: pick a unique name and play. The browser remembers you.
 * A recovery code is shown once so the same name can be used on another device.
 */
export function NameGate({ title = 'What should we call you?', subtitle }: { title?: string; subtitle?: string }) {
  const { claim, recover } = useIdentity();
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'claim' | 'recover'>('claim');
  const [code, setCode] = useState('');

  const valid = NAME_REGEX.test(name.trim());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return setError('Use 2–20 letters, numbers, spaces, - or _');
    setBusy(true);
    setError(null);
    try {
      if (mode === 'claim') {
        await claim(name.trim());
      } else {
        await recover(name.trim(), code.trim());
        toast(`Welcome back, ${name.trim()}`, 'success');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong');
      setBusy(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      <h1 className="text-2xl font-semibold tracking-tight">{mode === 'claim' ? title : 'Use your name on this device'}</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">
        {mode === 'claim' ? (subtitle ?? 'Pick a unique name. This browser will remember you – no password needed.') : 'Enter your name and the recovery code you saved.'}
      </p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="name">Display name</Label>
          <Input id="name" autoFocus autoComplete="nickname" maxLength={20} placeholder="e.g. Maverick" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {mode === 'recover' && (
          <div className="space-y-1.5">
            <Label htmlFor="code">Recovery code</Label>
            <Input id="code" placeholder="XXXX-XXXX-XXXX" className="font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value)} />
          </div>
        )}
        {error && <p className="text-sm text-loss">{error}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={busy || !valid || (mode === 'recover' && code.trim().length < 8)}>
          {busy ? <Spinner /> : mode === 'claim' ? 'Continue' : 'Recover'}
        </Button>
      </form>
      <button
        type="button"
        className="mt-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => {
          setMode(mode === 'claim' ? 'recover' : 'claim');
          setError(null);
        }}
      >
        <KeyRound className="h-3.5 w-3.5" />
        {mode === 'claim' ? 'Already have a name? Use a recovery code' : 'Pick a new name instead'}
      </button>
    </div>
  );
}

/** Rendered once at the app root so it survives the page switching after sign-in. */
export function RecoveryCodeDialog() {
  const { recoveryCode, clearRecoveryCode, identity } = useIdentity();
  const [copied, setCopied] = useState(false);
  return (
    <Dialog open={recoveryCode !== null} onOpenChange={(o) => !o && clearRecoveryCode()}>
      <DialogContent onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Save your recovery code</DialogTitle>
          <DialogDescription>
            This browser now remembers you. To use the name <strong className="text-foreground">{identity?.name}</strong> on another device, you’ll need this code. It’s shown only once.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3">
          <code className="font-mono text-lg tracking-widest" data-testid="recovery-code">
            {recoveryCode}
          </code>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Copy recovery code"
            onClick={async () => {
              await navigator.clipboard?.writeText(recoveryCode ?? '').catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="text-win" /> : <Copy />}
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={clearRecoveryCode} className="w-full sm:w-auto">
            I’ve saved it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
