import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { env } from './env';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

/** 32 random bytes, base64url. Used as a long-lived device bearer token. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(secret, salt, 32);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = await scryptAsync(secret, Buffer.from(saltB64, 'base64'), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Unambiguous alphabet: no 0/O/1/I/L.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function randomCode(length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

/** 8 characters from a 31-symbol alphabet ≈ 39.6 bits; combined with rate limiting this is unguessable. */
export const newRoomCode = () => randomCode(8);
/** Recovery code shown once to the user, e.g. "K7QX-M2PA-9TRB". */
export const newRecoveryCode = () => [randomCode(4), randomCode(4), randomCode(4)].join('-');

// --- AES-256-GCM at-rest encryption for hole cards & snapshots -------------

function key(): Buffer {
  return Buffer.from(env().CARD_ENCRYPTION_KEY, 'base64');
}

export function encrypt(plain: Buffer | string): Uint8Array<ArrayBuffer> {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Layout: version(1) | iv(12) | tag(16) | ciphertext
  return new Uint8Array(Buffer.concat([Buffer.from([1]), iv, tag, data]));
}

export function decrypt(blob: Uint8Array): Buffer {
  const buf = Buffer.from(blob);
  if (buf[0] !== 1) throw new Error('Unknown ciphertext version');
  const iv = buf.subarray(1, 13);
  const tag = buf.subarray(13, 29);
  const data = buf.subarray(29);
  const decipher = createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

export const encryptJson = (v: unknown) => encrypt(JSON.stringify(v));
export const decryptJson = <T>(blob: Uint8Array): T => JSON.parse(decrypt(blob).toString('utf8')) as T;
