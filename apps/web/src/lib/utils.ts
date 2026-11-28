import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function initials(name: string): string {
  const parts = name.trim().split(/[\s_-]+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

/** Stable muted hue per user for avatars. */
export function avatarHue(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function formatDuration(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // Fallback for very old browsers / insecure contexts.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (crypto.getRandomValues(new Uint8Array(1))[0]! & 15) >>> 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Accepts a bare room code or a full invite link. */
export function extractRoomCode(input: string): string | null {
  const trimmed = input.trim();
  const fromUrl = /\/room\/([A-Za-z2-9]{6,12})/.exec(trimmed);
  const raw = fromUrl ? fromUrl[1]! : trimmed;
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z2-9]{6,12}$/.test(code) ? code : null;
}

/** sessionStorage key used to prefill the create form ("start another session"). */
export const PREFILL_KEY = 'pokerroom.prefill';
