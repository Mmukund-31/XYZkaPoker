import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run a real backend (port 4100) and the Next.js app (port 3100).
 * They use the development database configured in apps/server/.env; player names are random.
 */
const API = 'http://localhost:4100';
const WEB = 'http://localhost:3100';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: WEB, trace: 'retain-on-failure', ...devices['Desktop Chrome'] },
  webServer: [
    {
      command: 'npm run dev -w apps/server',
      cwd: '../..',
      url: `${API}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        PORT: '4100',
        CORS_ORIGINS: WEB,
        NEXT_HAND_DELAY_MS: '1200',
        RATE_LIMIT_MULTIPLIER: '100',
        NODE_ENV: 'development',
      },
    },
    {
      command: 'npx next dev -p 3100',
      url: WEB,
      reuseExistingServer: false,
      timeout: 180_000,
      env: { NEXT_PUBLIC_API_URL: API },
    },
  ],
});
