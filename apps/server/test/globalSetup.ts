import { execSync } from 'node:child_process';

/** Apply migrations (non-destructive) to the dedicated test database. Tests truncate their own data. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://poker:poker@localhost:5434/pokerroom_test';
  if (!/_test\b/.test(url)) throw new Error('Refusing to run tests against a database whose name does not end in _test');
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
}
