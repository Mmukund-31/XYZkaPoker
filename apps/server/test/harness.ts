import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { RoomConfigInput, RoomStatePayload } from '@pokerroom/shared';
import { type Socket, io as ioc } from 'socket.io-client';
import { buildServer } from '../src/app';
import { db } from '../src/db';
import { loadEnv } from '../src/env';

export type Harness = Awaited<ReturnType<typeof startHarness>>;

export async function startHarness(envOverrides: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(envOverrides)) process.env[k] = v;
  loadEnv();
  const server = await buildServer();
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  const port = (server.app.server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const clients: Client[] = [];

  async function api<T = unknown>(method: string, path: string, body?: unknown, token?: string): Promise<{ status: number; body: T }> {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* csv etc. */
    }
    return { status: res.status, body: parsed as T };
  }

  async function user(name: string) {
    const r = await api<{ token: string; id: string; recoveryCode: string }>('POST', '/api/identity', { name });
    if (r.status !== 200) throw new Error(`identity failed: ${JSON.stringify(r.body)}`);
    return { name, ...r.body };
  }

  async function client(u: { token: string; id: string; name: string }) {
    const c = new Client(base, u);
    await c.connect();
    clients.push(c);
    return c;
  }

  async function createRoom(token: string, config: RoomConfigInput, password?: string) {
    const r = await api<{ code: string }>('POST', '/api/rooms', { config, ...(password ? { password } : {}) }, token);
    if (r.status !== 200) throw new Error(`create room failed: ${JSON.stringify(r.body)}`);
    return r.body.code;
  }

  async function close() {
    for (const c of clients) c.socket.disconnect();
    await server.rooms.drain();
    server.io.close();
    await server.app.close();
  }

  return { ...server, base, api, user, client, createRoom, close };
}

export async function resetDb() {
  for (let attempt = 0; ; attempt++) {
    try {
      await db().$executeRawUnsafe(
        'TRUNCATE "SettlementCorrection","SessionSettlement","GameEvent","TransactionLedger","PlayerHand","PokerHand","PlayerSession","PokerSession","RoomPlayer","PokerRoom","DeviceToken","User" CASCADE',
      );
      return;
    } catch (e) {
      // A straggling timer transaction from a previous test can briefly hold row locks.
      if (attempt >= 4) throw e;
      await sleep(200);
    }
  }
}

type AckRes<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export class Client {
  socket!: Socket;
  latest: RoomStatePayload | null = null;
  states: RoomStatePayload[] = [];
  ended: { sessionId: string } | null = null;
  private waiters: (() => void)[] = [];

  constructor(
    private readonly base: string,
    public readonly user: { token: string; id: string; name: string },
  ) {}

  connect(): Promise<void> {
    this.socket = ioc(this.base, { auth: { token: this.user.token }, transports: ['websocket'], reconnection: false, forceNew: true });
    this.socket.on('room:state', (p: RoomStatePayload) => {
      if (!this.latest || p.state.version >= this.latest.state.version) this.latest = p;
      this.states.push(p);
      this.notify();
    });
    this.socket.on('session:ended', (p: { sessionId: string }) => {
      this.ended = p;
      this.notify();
    });
    return new Promise((resolve, reject) => {
      this.socket.once('connect', () => resolve());
      this.socket.once('connect_error', (e) => reject(e));
    });
  }

  private notify() {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  emit<T = unknown>(event: string, payload: unknown = {}): Promise<AckRes<T>> {
    return new Promise((resolve) => this.socket.emit(event, payload, (r: AckRes<T>) => resolve(r)));
  }

  async must<T = unknown>(event: string, payload: unknown = {}): Promise<T> {
    const r = await this.emit<T>(event, payload);
    if (!r.ok) throw new Error(`${event} failed: ${r.error.code} ${r.error.message}`);
    return r.data;
  }

  async join(code: string, password?: string) {
    const view = await this.must<RoomStatePayload>('room:join', { code, ...(password ? { password } : {}) });
    if (!this.latest || view.state.version >= this.latest.state.version) this.latest = view;
    return view;
  }

  async waitFor(pred: (p: RoomStatePayload) => boolean, timeoutMs = 10_000, label = 'condition'): Promise<RoomStatePayload> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.latest && pred(this.latest)) return this.latest;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`Timed out waiting for ${label} (${this.user.name}); status=${this.latest?.state.status} hand=${JSON.stringify(this.latest?.state.hand?.stage)}`);
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left);
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  get myTurn() {
    return !!this.latest?.me.legal;
  }

  async act(action: string, amount?: number) {
    const p = this.latest!;
    return this.emit('game:action', {
      actionId: randomUUID(),
      handNumber: p.state.hand!.handNumber,
      version: p.state.version,
      action,
      ...(amount !== undefined ? { amount } : {}),
    });
  }

  disconnect() {
    this.socket.disconnect();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Strategy for bots: mostly passive, occasionally aggressive. Deterministic by step counter. */
export function botChoice(p: RoomStatePayload, step: number): { action: string; amount?: number } {
  const l = p.me.legal!;
  const r = step % 7;
  if (r === 0 && (l.canBet || l.canRaise)) return { action: l.canBet ? 'bet' : 'raise', amount: l.minTo };
  if (r === 3 && l.canCall && l.callAmount > 60) return { action: 'fold' };
  if (l.canCheck) return { action: 'check' };
  if (l.canCall) return { action: 'call' };
  return { action: 'fold' };
}

/** Drive bots until `done` returns true. Only the acting client sends an action. */
export async function drive(clients: Client[], done: () => boolean, opts: { maxSteps?: number; choose?: typeof botChoice } = {}) {
  const choose = opts.choose ?? botChoice;
  let step = 0;
  while (!done()) {
    if (++step > (opts.maxSteps ?? 2000)) throw new Error('drive: too many steps');
    const actor = clients.find((c) => c.myTurn);
    if (!actor) {
      await Promise.race(clients.map((c) => c.waitFor(() => c.myTurn || done(), 3000).catch(() => null)));
      continue;
    }
    const v = actor.latest!.state.version;
    const { action, amount } = choose(actor.latest!, step);
    const r = await actor.act(action, amount);
    if (!r.ok) {
      if (r.error.code === 'STALE' || r.error.code === 'NOT_YOUR_TURN') {
        await sleep(10);
        continue;
      }
      throw new Error(`action ${action} failed: ${r.error.code} ${r.error.message}`);
    }
    await actor.waitFor((p) => p.state.version > v, 5000, 'state after action');
  }
}

export const baseConfig: RoomConfigInput = { roomName: 'Friday Night Poker', buyIn: 500, smallBlind: 10, bigBlind: 20 };
