'use client';

import { type RoomConfig, RoomConfigSchema, formatChipsAsCurrency } from '@pokerroom/shared';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Spinner } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/controls';
import { Input, Label } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export const DEFAULT_CONFIG: RoomConfig = RoomConfigSchema.parse({ roomName: 'Friday Night Poker' });

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AUD', 'CAD'];

function NumberField({
  id,
  label,
  value,
  onChange,
  min = 0,
  hint,
  suffix,
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  hint?: string;
  suffix?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          step={1}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value === '' ? null : Math.floor(Number(e.target.value)))}
          className={cn('tabular', suffix && 'pr-12')}
        />
        {suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>}
      </div>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <div className="text-sm">{title}</div>
        {desc && <div className="text-xs text-muted-foreground">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

export interface ConfigSubmit {
  config: RoomConfig;
  password?: string;
}

export function RoomConfigForm({
  initial = DEFAULT_CONFIG,
  submitLabel,
  onSubmit,
  showPassword = true,
}: {
  initial?: RoomConfig;
  submitLabel: string;
  onSubmit: (v: ConfigSubmit) => Promise<void>;
  showPassword?: boolean;
}) {
  const [c, setC] = useState<Record<string, unknown> & Partial<RoomConfig>>({ ...initial });
  const [password, setPassword] = useState('');
  const [usePassword, setUsePassword] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chipValue, setChipValue] = useState(() => String(((initial.currency.minorUnits / initial.currency.chips) / 100).toString()));

  const set = <K extends keyof RoomConfig>(k: K, v: RoomConfig[K] | null) => setC((prev) => ({ ...prev, [k]: v }));

  const parsed = useMemo(() => {
    const minor = Math.round(Number(chipValue || '0') * 100);
    const candidate = {
      ...c,
      currency: { code: c.currency?.code ?? 'INR', chips: 1, minorUnits: Number.isFinite(minor) ? minor : 0 },
    };
    return RoomConfigSchema.safeParse(candidate);
  }, [c, chipValue]);

  const issues = parsed.success ? [] : parsed.error.issues.map((i) => i.message);
  const bb = (c.bigBlind as number | null) ?? 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!parsed.success) return setError(issues[0] ?? 'Check the settings');
    if (usePassword && password.length < 1) return setError('Enter a password or turn protection off');
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ config: parsed.data, ...(usePassword && password ? { password } : {}) });
    } catch (err) {
      setError((err as { message?: string }).message ?? 'Could not save');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <section className="space-y-4 rounded-2xl border border-border bg-surface p-5">
        <div className="space-y-1.5">
          <Label htmlFor="roomName">Room name</Label>
          <Input id="roomName" maxLength={40} value={(c.roomName as string) ?? ''} onChange={(e) => set('roomName', e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <NumberField id="sb" label="Small blind" value={c.smallBlind as number | null} onChange={(v) => set('smallBlind', v as number)} min={1} />
          <NumberField id="bb" label="Big blind" value={c.bigBlind as number | null} onChange={(v) => set('bigBlind', v as number)} min={1} />
        </div>
        <div className="space-y-2">
          <NumberField id="buyIn" label="Buy-in (starting chips)" value={c.buyIn as number | null} onChange={(v) => set('buyIn', v as number)} min={1} suffix="chips" />
          <div className="flex gap-1.5">
            {[50, 100, 200].map((n) => (
              <button
                key={n}
                type="button"
                disabled={!bb}
                onClick={() => set('buyIn', n * bb)}
                className={cn(
                  'rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground',
                  c.buyIn === n * bb && 'border-primary/50 text-foreground',
                )}
              >
                {n} BB
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <NumberField id="minPlayers" label="Min players" value={c.minPlayers as number | null} onChange={(v) => set('minPlayers', v as number)} min={2} />
          <NumberField id="maxPlayers" label="Max players" value={c.maxPlayers as number | null} onChange={(v) => set('maxPlayers', v as number)} min={2} />
        </div>
        <div className="space-y-1.5">
          <Label>Chip value (for the settlement report)</Label>
          <div className="flex gap-2">
            <div className="flex h-10 items-center rounded-lg border border-input bg-surface px-3 text-sm text-muted-foreground">1 chip =</div>
            <Input
              aria-label="Value of one chip"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={chipValue}
              onChange={(e) => setChipValue(e.target.value)}
              className="tabular"
            />
            <select
              aria-label="Currency"
              value={c.currency?.code ?? 'INR'}
              onChange={(e) => setC((p) => ({ ...p, currency: { ...(p.currency ?? DEFAULT_CONFIG.currency), code: e.target.value } }))}
              className="h-10 rounded-lg border border-input bg-surface px-2 text-sm"
            >
              {CURRENCIES.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {parsed.success && (
            <p className="text-[11px] text-muted-foreground">
              A {parsed.data.buyIn.toLocaleString()}-chip buy-in is worth {formatChipsAsCurrency(parsed.data.buyIn, parsed.data.currency)}. Virtual chips only – no money is handled.
            </p>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-surface">
        <button type="button" onClick={() => setAdvanced((a) => !a)} className="flex w-full items-center justify-between px-5 py-4 text-sm font-medium">
          Advanced settings
          <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', advanced && 'rotate-180')} />
        </button>
        <AnimatePresence initial={false}>
          {advanced && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
              <div className="divide-y divide-border border-t border-border px-5">
                <Row title="Allow rebuys" desc="Players below the buy-in can rebuy between hands">
                  <Switch checked={!!c.allowRebuys} onCheckedChange={(v) => set('allowRebuys', v)} />
                </Row>
                {c.allowRebuys && (
                  <div className="py-3">
                    <NumberField id="maxRebuys" label="Max rebuys per player" hint="0 = unlimited" value={c.maxRebuys as number | null} onChange={(v) => set('maxRebuys', v as number)} />
                  </div>
                )}
                <Row title="Allow late joining" desc="New players can sit down after the game starts">
                  <Switch checked={!!c.allowLateJoin} onCheckedChange={(v) => set('allowLateJoin', v)} />
                </Row>
                <div className="py-3">
                  <NumberField id="turnTime" label="Turn timer" suffix="sec" value={c.turnTimeSeconds as number | null} onChange={(v) => set('turnTimeSeconds', v as number)} min={10} hint="After it runs out: check if possible, otherwise fold" />
                </div>
                <Row title="Game duration" desc="Optional reminder to wrap up">
                  <Switch checked={c.durationMinutes !== null && c.durationMinutes !== undefined} onCheckedChange={(v) => set('durationMinutes', v ? 120 : null)} />
                </Row>
                {c.durationMinutes != null && (
                  <div className="py-3">
                    <NumberField id="duration" label="Duration" suffix="min" value={c.durationMinutes as number | null} onChange={(v) => set('durationMinutes', v as number)} min={10} />
                  </div>
                )}
                <Row title="Blind escalation" desc="Raise the blinds at intervals">
                  <Switch checked={!!c.blindEscalation} onCheckedChange={(v) => set('blindEscalation', v ? { everyMinutes: 20, percent: 150 } : null)} />
                </Row>
                {c.blindEscalation && (
                  <div className="grid grid-cols-2 gap-3 py-3">
                    <NumberField
                      id="escEvery"
                      label="Every"
                      suffix="min"
                      value={c.blindEscalation.everyMinutes}
                      onChange={(v) => set('blindEscalation', { ...c.blindEscalation!, everyMinutes: v ?? 0 })}
                    />
                    <NumberField
                      id="escPct"
                      label="Increase to"
                      suffix="%"
                      value={c.blindEscalation.percent}
                      onChange={(v) => set('blindEscalation', { ...c.blindEscalation!, percent: v ?? 0 })}
                      hint="150% = blinds × 1.5"
                    />
                  </div>
                )}
                {showPassword && (
                  <>
                    <Row title="Password protection" desc="Rooms are private and invite-only by default">
                      <Switch checked={usePassword} onCheckedChange={setUsePassword} />
                    </Row>
                    {usePassword && (
                      <div className="relative py-3">
                        <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input aria-label="Room password" type="password" placeholder="Room password" className="pl-9" value={password} onChange={(e) => setPassword(e.target.value)} maxLength={64} />
                      </div>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {(error || (issues.length > 0 && c.roomName)) && <p className="text-sm text-loss">{error ?? issues[0]}</p>}
      <Button type="submit" size="xl" className="w-full" disabled={busy || !parsed.success}>
        {busy ? <Spinner /> : submitLabel}
      </Button>
    </form>
  );
}
