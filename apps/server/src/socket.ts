import type { Server, Socket } from 'socket.io';
import { z } from 'zod';
import {
  ActionIdPayload,
  EndSessionPayload,
  GameActionPayload,
  JoinRoomPayload,
  ReadyPayload,
  RemovePlayerPayload,
  SitPayload,
  UpdateBlindsPayload,
  UpdateConfigPayload,
} from '@pokerroom/shared';
import { type AuthUser, userFromToken } from './auth';
import { env } from './env';
import { AppError, toClientError } from './errors';
import type { RoomActor } from './rooms/RoomActor';
import type { RoomRegistry } from './rooms/registry';

interface SocketData {
  user: AuthUser;
  roomCode: string | null;
}

type AckFn = (res: unknown) => void;

const SitOutPayload = z.object({ sittingOut: z.boolean() });
const Empty = z.object({}).passthrough();

/** Sliding-window rate limiter per socket. */
function limiter(max: number, windowMs: number) {
  const hits: number[] = [];
  return () => {
    const now = Date.now();
    while (hits.length && now - hits[0]! > windowMs) hits.shift();
    if (hits.length >= max) return false;
    hits.push(now);
    return true;
  };
}

export function registerSockets(io: Server, rooms: RoomRegistry) {
  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown })?.token;
      const user = await userFromToken(typeof token === 'string' ? token : null);
      if (!user) return next(new Error('UNAUTHORIZED'));
      (socket.data as SocketData) = { user, roomCode: null };
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    const allow = limiter(40 * env().RATE_LIMIT_MULTIPLIER, 10_000);

    const currentRoom = async (): Promise<RoomActor> => {
      if (!data.roomCode) throw new AppError('NO_ROOM', 'Join a room first');
      return rooms.get(data.roomCode);
    };

    function on<S extends z.ZodTypeAny>(event: string, schema: S, fn: (payload: z.infer<S>, actor: RoomActor) => Promise<unknown>, needsRoom = true) {
      socket.on(event, async (raw: unknown, maybeAck?: unknown) => {
        const ack: AckFn = typeof maybeAck === 'function' ? (maybeAck as AckFn) : () => {};
        try {
          if (!allow()) throw new AppError('RATE_LIMITED', 'Slow down a little');
          const payload = schema.parse(raw ?? {});
          const actor = needsRoom ? await currentRoom() : (undefined as unknown as RoomActor);
          const result = await fn(payload, actor);
          ack({ ok: true, data: result ?? null });
        } catch (err) {
          const e = toClientError(err);
          ack({ ok: false, error: { code: e.code, message: e.message } });
        }
      });
    }

    on(
      'room:join',
      JoinRoomPayload,
      async ({ code, password }) => {
        const actor = await rooms.get(code);
        if (data.roomCode && data.roomCode !== code) {
          const prev = rooms.peek(data.roomCode);
          if (prev) await prev.detach(data.user.id, socket.id);
        }
        if (actor.status !== 'ENDED' || !actor.data.members.some((m) => m.userId === data.user.id)) {
          await actor.join(data.user, password);
        }
        const view = await actor.attach(data.user.id, socket.id);
        data.roomCode = code;
        return view;
      },
      false,
    );

    on('room:resync', Empty, async (_p, actor) => actor.viewFor(data.user.id));
    on('room:ready', ReadyPayload, async ({ ready }, actor) => actor.setReady(data.user.id, ready));
    on('room:seat', SitPayload, async ({ seat }, actor) => actor.changeSeat(data.user.id, seat));
    on('room:sitOut', SitOutPayload, async ({ sittingOut }, actor) => actor.setSitOut(data.user.id, sittingOut));
    on('room:leave', Empty, async (_p, actor) => {
      await actor.leave(data.user.id);
      await actor.detach(data.user.id, socket.id);
      data.roomCode = null;
    });
    on('game:action', GameActionPayload, async (p, actor) => actor.action(data.user.id, p));
    on('game:rebuy', ActionIdPayload, async (_p, actor) => actor.rebuy(data.user.id));
    on('admin:start', Empty, async (_p, actor) => actor.start(data.user.id));
    on('admin:pause', Empty, async (_p, actor) => actor.pause(data.user.id));
    on('admin:resume', Empty, async (_p, actor) => actor.resume(data.user.id));
    on('admin:remove', RemovePlayerPayload, async ({ userId }, actor) => actor.removeMember(data.user.id, userId));
    on('admin:end', EndSessionPayload, async ({ force }, actor) => actor.end(data.user.id, force));
    on('admin:config', UpdateConfigPayload, async ({ config }, actor) => actor.updateConfig(data.user.id, config));
    on('admin:blinds', UpdateBlindsPayload, async ({ smallBlind, bigBlind }, actor) => actor.updateBlinds(data.user.id, smallBlind, bigBlind));

    socket.on('disconnect', () => {
      if (!data.roomCode) return;
      const actor = rooms.peek(data.roomCode);
      if (actor) void actor.detach(data.user.id, socket.id).catch(() => {});
    });
  });
}
