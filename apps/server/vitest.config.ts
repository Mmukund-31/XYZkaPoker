import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/globalSetup.ts'],
    // Tests share one database; run files sequentially.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      RATE_LIMIT_MULTIPLIER: '1000',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://poker:poker@localhost:5434/pokerroom_test',
      CARD_ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      CORS_ORIGINS: 'http://localhost:3000',
      NEXT_HAND_DELAY_MS: '30',
      AUTO_SITOUT_MS: '600000',
      DISCONNECT_GRACE_MS: '0',
      ADMIN_SUCCESSION_MS: '300000',
    },
  },
});
