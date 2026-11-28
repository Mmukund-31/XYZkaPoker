import type { User } from '@prisma/client';
import { db } from './db';
import { AppError } from './errors';
import { hashSecret, newRecoveryCode, newToken, sha256, verifySecret } from './security';

export type AuthUser = Pick<User, 'id' | 'name' | 'avatarSeed'>;

export async function userFromToken(token: string | undefined | null): Promise<AuthUser | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const device = await db().deviceToken.findUnique({
    where: { tokenHash: sha256(token) },
    include: { user: { select: { id: true, name: true, avatarSeed: true } } },
  });
  if (!device) return null;
  // Touch at most once an hour to avoid write amplification.
  if (Date.now() - device.lastSeenAt.getTime() > 3_600_000) {
    void db().deviceToken.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
  }
  return device.user;
}

export function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m ? m[1]!.trim() : null;
}

/** Claim a unique display name. Returns the device token and a one-time recovery code. */
export async function createIdentity(name: string) {
  const nameLower = name.toLowerCase();
  const existing = await db().user.findUnique({ where: { nameLower } });
  if (existing) throw new AppError('NAME_TAKEN', 'That name is already taken. Pick another, or use your recovery code.', 409);
  const recoveryCode = newRecoveryCode();
  const token = newToken();
  try {
    const user = await db().user.create({
      data: {
        name,
        nameLower,
        avatarSeed: sha256(`${nameLower}:${Date.now()}`).slice(0, 8),
        recoveryHash: await hashSecret(recoveryCode),
        devices: { create: { tokenHash: sha256(token) } },
      },
    });
    return { user, token, recoveryCode };
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new AppError('NAME_TAKEN', 'That name is already taken.', 409);
    throw e;
  }
}

/** Claim an existing name on a new device with the recovery code. */
export async function recoverIdentity(name: string, recoveryCode: string) {
  const user = await db().user.findUnique({ where: { nameLower: name.toLowerCase() } });
  const ok = user ? await verifySecret(recoveryCode.toUpperCase(), user.recoveryHash) : false;
  if (!user || !ok) throw new AppError('BAD_RECOVERY', 'Name or recovery code is incorrect', 401);
  const token = newToken();
  await db().deviceToken.create({ data: { userId: user.id, tokenHash: sha256(token) } });
  return { user, token };
}

export async function revokeToken(token: string) {
  await db().deviceToken.deleteMany({ where: { tokenHash: sha256(token) } });
}
