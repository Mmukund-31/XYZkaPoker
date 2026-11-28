import { buildServer } from './app';
import { disconnectDb } from './db';
import { loadEnv } from './env';

async function main() {
  const e = loadEnv();
  const { app, io, rooms } = await buildServer();
  const recovered = await rooms.recoverActive();
  if (recovered) app.log.info(`Recovered ${recovered} active room(s) from the database`);
  await app.listen({ port: e.PORT, host: e.HOST });

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    io.close();
    await rooms.drain();
    await app.close();
    await disconnectDb();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
