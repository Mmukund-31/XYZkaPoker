import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { Server } from 'socket.io';
import { env } from './env';
import { registerRoutes } from './http';
import { RoomRegistry } from './rooms/registry';
import { registerSockets } from './socket';

export async function buildServer() {
  const e = env();
  const origins = e.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  const app = Fastify({ logger: e.NODE_ENV === 'test' ? false : { level: 'info' }, trustProxy: true, bodyLimit: 64 * 1024 });
  await app.register(cors, { origin: origins, credentials: false });
  await app.register(rateLimit, { max: 300 * e.RATE_LIMIT_MULTIPLIER, timeWindow: '1 minute' });

  const io = new Server(app.server, {
    cors: { origin: origins },
    maxHttpBufferSize: 32 * 1024,
    pingInterval: 10_000,
    pingTimeout: 8_000,
  });
  const rooms = new RoomRegistry({ emit: (socketId, event, payload) => io.to(socketId).emit(event, payload) });

  registerRoutes(app, rooms);
  registerSockets(io, rooms);

  return { app, io, rooms };
}
