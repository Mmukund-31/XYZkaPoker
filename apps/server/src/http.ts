import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  CreateRoomSchema,
  IdentitySchema,
  RecoverSchema,
  RoomCodeSchema,
  type IdentityResponse,
  type MeResponse,
  type RoomPreview,
  type RoomSummary,
  type SessionDetail,
  type SettlementView,
} from '@pokerroom/shared';
import { type AuthUser, bearer, createIdentity, recoverIdentity, revokeToken, userFromToken } from './auth';
import { db } from './db';
import { env } from './env';
import { AppError, forbidden, notFound, toClientError, unauthorized } from './errors';
import type { RoomRegistry } from './rooms/registry';
import { isActiveMember } from './rooms/state';

async function requireUser(req: FastifyRequest): Promise<AuthUser> {
  const user = await userFromToken(bearer(req.headers.authorization));
  if (!user) throw unauthorized();
  return user;
}

export function registerRoutes(app: FastifyInstance, rooms: RoomRegistry) {
  const RL = env().RATE_LIMIT_MULTIPLIER;
  app.setErrorHandler((err, _req, reply) => {
    // Fastify's own errors (rate limit, bad JSON) carry a statusCode.
    const fe = err as { statusCode?: number; message?: string };
    if (fe.statusCode && fe.statusCode < 500 && !(err instanceof AppError)) {
      return reply.status(fe.statusCode).send({ error: { code: 'REQUEST_ERROR', message: fe.message ?? 'Bad request' } });
    }
    const e = toClientError(err);
    return reply.status(e.status).send({ error: { code: e.code, message: e.message } });
  });

  app.get('/health', async () => ({ ok: true }));

  // --- Identity ------------------------------------------------------------
  app.post('/api/identity', { config: { rateLimit: { max: 10 * RL, timeWindow: '1 minute' } } }, async (req) => {
    const { name } = IdentitySchema.parse(req.body);
    const { user, token, recoveryCode } = await createIdentity(name);
    const res: IdentityResponse = { id: user.id, name: user.name, avatarSeed: user.avatarSeed, token, recoveryCode };
    return res;
  });

  app.post('/api/identity/recover', { config: { rateLimit: { max: 5 * RL, timeWindow: '1 minute' } } }, async (req) => {
    const { name, recoveryCode } = RecoverSchema.parse(req.body);
    const { user, token } = await recoverIdentity(name, recoveryCode);
    const res: IdentityResponse = { id: user.id, name: user.name, avatarSeed: user.avatarSeed, token };
    return res;
  });

  app.post('/api/identity/logout', async (req) => {
    const token = bearer(req.headers.authorization);
    if (token) await revokeToken(token);
    return { ok: true };
  });

  app.get('/api/me', async (req) => {
    const u = await requireUser(req);
    const res: MeResponse = { id: u.id, name: u.name, avatarSeed: u.avatarSeed };
    return res;
  });

  app.get('/api/me/rooms', async (req) => {
    const u = await requireUser(req);
    const memberships = await db().roomPlayer.findMany({
      where: { userId: u.id, status: { not: 'REMOVED' } },
      orderBy: { joinedAt: 'desc' },
      take: 30,
      include: {
        room: {
          include: {
            session: { include: { settlement: true, players: { where: { userId: u.id } } } },
          },
        },
      },
    });
    const out: RoomSummary[] = memberships.map((m) => {
      const s = m.room.session;
      const ps = s?.players[0];
      const live = rooms.peek(m.room.roomCode);
      const status = live?.status ?? m.room.status;
      const liveMember = live?.data.members.find((x) => x.userId === u.id);
      return {
        code: m.room.roomCode,
        name: m.room.roomName,
        status,
        isAdmin: (live?.data.adminId ?? m.room.adminId) === u.id,
        isActiveMember: liveMember ? isActiveMember(liveMember) : m.status === 'JOINED' || m.status === 'SEATED',
        sessionId: s?.id ?? null,
        startedAt: s?.startedAt.toISOString() ?? null,
        endedAt: s?.endedAt?.toISOString() ?? null,
        totalHands: s?.totalHands ?? 0,
        myNet: ps?.netResult ?? null,
        verified: s?.settlement?.accountingVerified ?? null,
        createdAt: m.room.createdAt.toISOString(),
      };
    });
    return out;
  });

  // --- Rooms ---------------------------------------------------------------
  app.post('/api/rooms', { config: { rateLimit: { max: 20 * RL, timeWindow: '1 minute' } } }, async (req) => {
    const u = await requireUser(req);
    const { config, password } = CreateRoomSchema.parse(req.body);
    const actor = await rooms.create(u.id, config, password);
    return { code: actor.code };
  });

  app.get('/api/rooms/:code', { config: { rateLimit: { max: 60 * RL, timeWindow: '1 minute' } } }, async (req) => {
    const u = await requireUser(req);
    const code = RoomCodeSchema.parse((req.params as { code: string }).code);
    const actor = await rooms.get(code).catch(() => {
      throw notFound('Room');
    });
    const d = actor.data;
    const me = d.members.find((m) => m.userId === u.id);
    const res: RoomPreview = {
      code: d.code,
      name: d.name,
      status: d.status,
      hasPassword: d.hasPassword,
      playerCount: d.members.filter(isActiveMember).length,
      maxPlayers: d.config.maxPlayers,
      smallBlind: d.config.smallBlind,
      bigBlind: d.config.bigBlind,
      buyIn: d.config.buyIn,
      isMember: !!me && isActiveMember(me),
      allowLateJoin: d.config.allowLateJoin,
    };
    return res;
  });

  // --- Sessions / settlement ----------------------------------------------
  async function loadSessionFor(userId: string, sessionId: string) {
    const s = await db().pokerSession.findUnique({
      where: { id: sessionId },
      include: {
        room: { include: { players: { select: { userId: true } } } },
        settlement: { include: { corrections: true } },
        players: { include: { user: { select: { id: true, name: true } } } },
        hands: { orderBy: { handNumber: 'asc' }, select: { handNumber: true, communityCards: true, status: true, result: true, startedAt: true, completedAt: true, dealerPosition: true, smallBlind: true, bigBlind: true } },
      },
    });
    if (!s) throw notFound('Session');
    const participant = s.players.some((p) => p.userId === userId) || s.room.players.some((p) => p.userId === userId);
    if (!participant) throw forbidden('Only participants can view this session');
    return s;
  }

  app.get('/api/sessions/:id', async (req) => {
    const u = await requireUser(req);
    const id = String((req.params as { id: string }).id).slice(0, 64);
    const s = await loadSessionFor(u.id, id);
    const names = Object.fromEntries(s.players.map((p) => [p.userId, p.user.name]));
    const res: SessionDetail = {
      sessionId: s.id,
      roomCode: s.room.roomCode,
      roomName: s.room.roomName,
      status: s.status,
      startedAt: s.startedAt.toISOString(),
      endedAt: s.endedAt?.toISOString() ?? null,
      totalHands: s.totalHands,
      config: s.room.configuration as SessionDetail['config'],
      players: s.players.map((p) => ({
        userId: p.userId,
        name: p.user.name,
        totalBuyIns: p.totalBuyIns,
        rebuys: p.rebuyCount,
        currentStack: p.currentStack,
        cashedOut: p.cashedOut,
        finalStack: p.finalStack,
        net: p.netResult,
      })),
      settlement: s.settlement
        ? {
            totalBuyIns: s.settlement.totalContributions,
            totalFinalStacks: s.settlement.totalFinalStacks,
            verified: s.settlement.accountingVerified,
            discrepancy: s.settlement.discrepancy,
            rows: s.settlement.rows as unknown as SettlementView['rows'],
            transfers: s.settlement.transfers as unknown as SettlementView['transfers'],
            currency: s.settlement.currency as unknown as SettlementView['currency'],
            notes: s.settlement.notes,
            finalizedAt: s.settlement.finalizedAt.toISOString(),
            corrections: s.settlement.corrections.map((c) => ({ reason: c.reason, delta: c.delta, createdAt: c.createdAt.toISOString() })),
          }
        : null,
      hands: s.hands.map((h) => ({
        handNumber: h.handNumber,
        board: h.communityCards,
        status: h.status,
        smallBlind: h.smallBlind,
        bigBlind: h.bigBlind,
        startedAt: h.startedAt.toISOString(),
        completedAt: h.completedAt?.toISOString() ?? null,
        result: h.result as SessionDetail['hands'][number]['result'],
      })),
      names,
    };
    return res;
  });

  app.get('/api/sessions/:id/settlement.csv', async (req, reply) => {
    const u = await requireUser(req);
    const id = String((req.params as { id: string }).id).slice(0, 64);
    const s = await loadSessionFor(u.id, id);
    if (!s.settlement) throw new AppError('NOT_SETTLED', 'This session has not been settled yet', 409);
    const rows = s.settlement.rows as { name: string; totalBuyIns: number; finalStack: number; net: number }[];
    const esc = (v: string | number) => {
      const str = String(v);
      // Neutralize spreadsheet formula injection and quote.
      const safe = /^[=+\-@]/.test(str) && typeof v === 'string' ? `'${str}` : str;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
      ['Session', s.room.roomName].map(esc).join(','),
      ['Verified', s.settlement.accountingVerified ? 'yes' : 'NO'].map(esc).join(','),
      '',
      ['Player', 'Buy-ins', 'Final chips', 'Net'].map(esc).join(','),
      ...rows.map((r) => [r.name, r.totalBuyIns, r.finalStack, r.net].map(esc).join(',')),
      ['Total', s.settlement.totalContributions, s.settlement.totalFinalStacks, s.settlement.totalFinalStacks - s.settlement.totalContributions].map(esc).join(','),
    ];
    const transfers = s.settlement.transfers as { fromName: string; toName: string; amount: number }[];
    if (transfers.length) {
      lines.push('', ['From', 'To', 'Chips'].map(esc).join(','));
      for (const t of transfers) lines.push([t.fromName, t.toName, t.amount].map(esc).join(','));
    }
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="settlement-${s.room.roomCode}.csv"`);
    return lines.join('\n');
  });
}
