import type { CurrencyConfig } from './schemas';

/**
 * Convert chips to currency minor units using integer math only.
 * Rounds half away from zero to the nearest minor unit (display only; chips remain authoritative).
 */
export function chipsToMinor(chips: number, cur: CurrencyConfig): number {
  const num = chips * cur.minorUnits;
  const sign = num < 0 ? -1 : 1;
  const abs = Math.abs(num);
  const q = Math.floor(abs / cur.chips);
  const r = abs - q * cur.chips;
  return sign * (r * 2 >= cur.chips ? q + 1 : q);
}

const SYMBOLS: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AUD: 'A$', CAD: 'C$', JPY: '¥' };

export function formatMinor(minor: number, code: string, opts: { signed?: boolean } = {}): string {
  const sign = minor < 0 ? '-' : opts.signed && minor > 0 ? '+' : '';
  const abs = Math.abs(minor);
  const major = Math.floor(abs / 100);
  const cents = abs % 100;
  const majorStr = major.toLocaleString('en-US');
  const sym = SYMBOLS[code.toUpperCase()] ?? `${code.toUpperCase()} `;
  return `${sign}${sym}${majorStr}${cents ? `.${String(cents).padStart(2, '0')}` : ''}`;
}

export function formatChipsAsCurrency(chips: number, cur: CurrencyConfig, opts: { signed?: boolean } = {}): string {
  return formatMinor(chipsToMinor(chips, cur), cur.code, opts);
}

export function formatChips(n: number, opts: { signed?: boolean } = {}): string {
  const sign = n < 0 ? '-' : opts.signed && n > 0 ? '+' : '';
  return `${sign}${Math.abs(n).toLocaleString('en-US')}`;
}
