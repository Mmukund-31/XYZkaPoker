import type { RoomConfig } from '@pokerroom/shared';
import { db } from '../db';
import { AppError, notFound } from '../errors';
import { decryptJson, hashSecret, newRoomCode } from '../security';
import { type SocketSink, RoomActor } from './RoomActor';
import type { MemberData, RoomData } from './state';

/**
 * In-memory registry of room actors. One server process owns all rooms (documented constraint).
 * Actors are loaded lazily from the database and eagerly on boot for rooms with a running session.
 */
export class RoomRegistry {
  private actors = new Map<string, RoomActor>();
  private loading = new Map<string, Promise<RoomActor>>();

  constructor(private readonly sink: SocketSink) {}

  async create(adminId: string, config: RoomConfig, password?: string): Promise<RoomActor> {
    const admin = await db().user.findUniqueOrThrow({ where: { id: adminId } });
    const passwordHash = password ? await hashSecret(password) : null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newRoomCode();
      try {
        const now = new Date();
        const room = await db().pokerRoom.create({
          data: {
            roomCode: code,
            roomName: config.roomName,
            adminId,
            configuration: config as object,
            passwordHash,
            players: { create: { userId: adminId, role: 'ADMIN', seat: 0, status: 'JOINED', joinedAt: now } },
          },
        });
        const member: MemberData = {
          userId: admin.id,
          name: admin.name,
          avatarSeed: admin.avatarSeed,
          role: 'ADMIN',
          status: 'JOINED',
          ready: true,
          seat: 0,
          joinedAt: now.getTime(),
          autoSatOut: false,
          leaving: false,
          timeouts: 0,
        };
        const data = freshData(room.id, code, config, adminId, !!passwordHash, now.getTime(), [member]);
        const actor = new RoomActor(data, passwordHash, { sink: this.sink });
        this.actors.set(code, actor);
        return actor;
      } catch (e) {
        if ((e as { code?: string }).code === 'P2002') continue; // code collision, retry
        throw e;
      }
    }
    throw new AppError('INTERNAL', 'Could not allocate a room code', 500);
  }

  async get(code: string): Promise<RoomActor> {
    const existing = this.actors.get(code);
    if (existing) return existing;
    const inflight = this.loading.get(code);
    if (inflight) return inflight;
    const p = this.load(code).finally(() => this.loading.delete(code));
    this.loading.set(code, p);
    return p;
  }

  peek(code: string): RoomActor | undefined {
    return this.actors.get(code);
  }

  private async load(code: string): Promise<RoomActor> {
    const room = await db().pokerRoom.findUnique({
      where: { roomCode: code },
      include: { players: { include: { user: true } } },
    });
    if (!room) throw notFound('Room');
    let data: RoomData;
    if (room.snapshot) {
      data = decryptJson<RoomData>(room.snapshot);
    } else {
      const members: MemberData[] = room.players.map((p) => ({
        userId: p.userId,
        name: p.user.name,
        avatarSeed: p.user.avatarSeed,
        role: p.role,
        status: p.status,
        ready: p.role === 'ADMIN',
        seat: p.seat,
        joinedAt: p.joinedAt.getTime(),
        autoSatOut: false,
        leaving: false,
        timeouts: 0,
      }));
      data = freshData(room.id, room.roomCode, room.configuration as RoomConfig, room.adminId, !!room.passwordHash, room.createdAt.getTime(), members);
      data.status = room.status;
    }
    const actor = new RoomActor(data, room.passwordHash, { sink: this.sink });
    actor.resumeAfterLoad();
    this.actors.set(code, actor);
    return actor;
  }

  /** On boot: bring back every room with a live session so timers keep running. */
  async recoverActive(): Promise<number> {
    const rooms = await db().pokerRoom.findMany({ where: { status: { in: ['ACTIVE', 'PAUSED', 'ENDING'] } }, select: { roomCode: true } });
    for (const r of rooms) {
      try {
        await this.get(r.roomCode);
      } catch (e) {
        console.error('[recover] failed to load room', r.roomCode, e);
      }
    }
    return rooms.length;
  }

  disposeAll() {
    for (const a of this.actors.values()) a.dispose();
    this.actors.clear();
  }

  /** Stop all timers and wait for any in-flight commands/transactions to finish (graceful shutdown). */
  async drain() {
    const actors = [...this.actors.values()];
    this.disposeAll();
    await Promise.all(actors.map((a) => a.idle().catch(() => {})));
  }

  /** Simulate a crash for tests: drop actors without touching the database. */
  forgetAll() {
    this.disposeAll();
  }
}

function freshData(roomId: string, code: string, config: RoomConfig, adminId: string, hasPassword: boolean, createdAt: number, members: MemberData[]): RoomData {
  return {
    roomId,
    code,
    name: config.roomName,
    status: 'LOBBY',
    adminId,
    config,
    hasPassword,
    createdAt,
    members,
    session: null,
    table: null,
    accounts: [],
    version: 1,
    seq: 0,
    turnVersion: 0,
    turnDeadline: null,
    nextHandAt: null,
    graceUsed: [],
    lastActions: {},
    log: [],
    processedActionIds: [],
    settlementSessionId: null,
  };
}
