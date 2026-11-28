import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type Harness, baseConfig, resetDb, startHarness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});
beforeEach(async () => {
  await resetDb();
});

describe('identity', () => {
  it('claims a unique name, case-insensitively', async () => {
    const a = await h.api<{ token: string; recoveryCode: string }>('POST', '/api/identity', { name: 'Alice' });
    expect(a.status).toBe(200);
    expect(a.body.token.length).toBeGreaterThan(30);
    expect(a.body.recoveryCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const dup = await h.api('POST', '/api/identity', { name: 'alice' });
    expect(dup.status).toBe(409);
  });

  it('validates names', async () => {
    expect((await h.api('POST', '/api/identity', { name: 'x' })).status).toBe(400);
    expect((await h.api('POST', '/api/identity', { name: '<script>' })).status).toBe(400);
  });

  it('identifies with the token and recovers on a new device', async () => {
    const a = await h.user('Bob');
    const me = await h.api<{ name: string }>('GET', '/api/me', undefined, a.token);
    expect(me.body.name).toBe('Bob');
    expect((await h.api('GET', '/api/me')).status).toBe(401);
    expect((await h.api('GET', '/api/me', undefined, 'x'.repeat(43))).status).toBe(401);

    const bad = await h.api('POST', '/api/identity/recover', { name: 'Bob', recoveryCode: 'AAAA-BBBB-CCCC' });
    expect(bad.status).toBe(401);
    const ok = await h.api<{ token: string; id: string }>('POST', '/api/identity/recover', { name: 'bob', recoveryCode: a.recoveryCode });
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(a.id);
    expect(ok.body.token).not.toBe(a.token);
    // both devices work
    expect((await h.api('GET', '/api/me', undefined, ok.body.token)).status).toBe(200);
    expect((await h.api('GET', '/api/me', undefined, a.token)).status).toBe(200);
  });

  it('rejects sockets without a valid token', async () => {
    const { io } = await import('socket.io-client');
    const s = io(h.base, { auth: { token: 'nope' }, transports: ['websocket'], reconnection: false, forceNew: true });
    const err = await new Promise<Error>((resolve) => s.once('connect_error', resolve));
    expect(err.message).toBe('UNAUTHORIZED');
    s.disconnect();
  });
});

describe('rooms and lobby', () => {
  it('creates a room with the creator as admin and validates config', async () => {
    const a = await h.user('Admin');
    const bad = await h.api('POST', '/api/rooms', { config: { ...baseConfig, smallBlind: 50, bigBlind: 20 } }, a.token);
    expect(bad.status).toBe(400);
    const code = await h.createRoom(a.token, baseConfig);
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    const ca = await h.client(a);
    const view = await ca.join(code);
    expect(view.state.adminId).toBe(a.id);
    expect(view.state.status).toBe('LOBBY');
    expect(view.state.config).toMatchObject({ buyIn: 500, smallBlind: 10, bigBlind: 20, maxPlayers: 10, minPlayers: 2 });
    expect(view.me.isAdmin).toBe(true);
  });

  it('four players join and everyone sees everyone; joining twice keeps the same seat', async () => {
    const users = await Promise.all(['A', 'B', 'C', 'D'].map((n) => h.user(`P${n}`)));
    const code = await h.createRoom(users[0]!.token, baseConfig);
    const clients = await Promise.all(users.map((u) => h.client(u)));
    for (const c of clients) await c.join(code);
    for (const c of clients) {
      const s = await c.waitFor((p) => p.state.members.length === 4);
      expect(new Set(s.state.members.map((m) => m.seat)).size).toBe(4);
    }
    const seatBefore = clients[1]!.latest!.state.members.find((m) => m.userId === users[1]!.id)!.seat;
    await clients[1]!.join(code);
    const again = await h.client(users[1]!); // second tab, same identity
    const v = await again.join(code);
    expect(v.state.members).toHaveLength(4);
    expect(v.state.members.find((m) => m.userId === users[1]!.id)!.seat).toBe(seatBefore);
  });

  it('enforces passwords, capacity and admin-only actions', async () => {
    const [a, b, c] = await Promise.all(['Ann', 'Ben', 'Cid'].map((n) => h.user(n)));
    const code = await h.createRoom(a!.token, { ...baseConfig, maxPlayers: 2 }, 'secret');
    const preview = await h.api<{ hasPassword: boolean; playerCount: number }>('GET', `/api/rooms/${code}`, undefined, b!.token);
    expect(preview.body).toMatchObject({ hasPassword: true, playerCount: 1 });
    const ca = await h.client(a!);
    await ca.join(code);
    const cb = await h.client(b!);
    expect((await cb.emit('room:join', { code })).ok).toBe(false);
    expect((await cb.emit('room:join', { code, password: 'wrong' })).ok).toBe(false);
    await cb.join(code, 'secret');
    const cc = await h.client(c!);
    const full = await cc.emit('room:join', { code, password: 'secret' });
    expect(full).toMatchObject({ ok: false, error: { code: 'ROOM_FULL' } });
    expect(await cb.emit('admin:start')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    // Actions on a room you haven't joined are rejected
    expect((await cc.emit('game:action', { actionId: crypto.randomUUID(), handNumber: 1, version: 1, action: 'fold' })).ok).toBe(false);
  });

  it('admin can edit settings and remove players only in the lobby; ready state is shown', async () => {
    const [a, b] = await Promise.all(['Ali', 'Bea'].map((n) => h.user(n)));
    const code = await h.createRoom(a!.token, baseConfig);
    const ca = await h.client(a!);
    const cb = await h.client(b!);
    await ca.join(code);
    await cb.join(code);
    await cb.must('room:ready', { ready: true });
    await ca.waitFor((p) => p.state.members.find((m) => m.userId === b!.id)?.ready === true);
    await ca.must('admin:config', { config: { ...baseConfig, roomName: 'Renamed', buyIn: 1000, smallBlind: 25, bigBlind: 50 } });
    const s = await cb.waitFor((p) => p.state.name === 'Renamed');
    expect(s.state.config.buyIn).toBe(1000);
    await ca.must('admin:remove', { userId: b!.id });
    await ca.waitFor((p) => p.state.members.every((m) => m.userId !== b!.id));
    expect((await cb.emit('room:join', { code })).ok).toBe(false);
  });

  it('cannot start without the minimum players; settings lock after start', async () => {
    const [a, b] = await Promise.all(['Xa', 'Xb'].map((n) => h.user(n)));
    const code = await h.createRoom(a!.token, { ...baseConfig, minPlayers: 3 });
    const ca = await h.client(a!);
    await ca.join(code);
    const cb = await h.client(b!);
    await cb.join(code);
    expect(await ca.emit('admin:start')).toMatchObject({ ok: false, error: { code: 'NOT_ENOUGH_PLAYERS' } });
    await ca.must('admin:config', { config: { ...baseConfig, minPlayers: 2 } });
    await ca.must('admin:start');
    expect(await ca.emit('admin:config', { config: baseConfig })).toMatchObject({ ok: false, error: { code: 'CONFIG_LOCKED' } });
  });

  it('lists my rooms for the dashboard', async () => {
    const a = await h.user('Dash');
    const code = await h.createRoom(a.token, baseConfig);
    const r = await h.api<{ code: string; isAdmin: boolean; isActiveMember: boolean }[]>('GET', '/api/me/rooms', undefined, a.token);
    expect(r.body[0]).toMatchObject({ code, isAdmin: true, isActiveMember: true });
  });
});
