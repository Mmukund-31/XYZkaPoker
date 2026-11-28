import { z } from 'zod';

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  CARD_ENCRYPTION_KEY: z
    .string()
    .min(1, 'CARD_ENCRYPTION_KEY is required')
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'CARD_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  PORT: z.coerce.number().int().default(4000),
  HOST: z.string().default('0.0.0.0'),
  NEXT_HAND_DELAY_MS: z.coerce.number().int().min(0).default(4000),
  ADMIN_SUCCESSION_MS: z.coerce.number().int().min(0).default(5 * 60_000),
  DISCONNECT_GRACE_MS: z.coerce.number().int().min(0).default(30_000),
  /** Players disconnected longer than this when a hand starts are auto-sat-out. */
  AUTO_SITOUT_MS: z.coerce.number().int().min(0).default(15_000),
  NODE_ENV: z.string().default('development'),
  /** Multiplies every rate limit (tests use a large value). */
  RATE_LIMIT_MULTIPLIER: z.coerce.number().positive().default(1),
  /** TEST ONLY: overrides every room's turn timer (ms). Ignored when NODE_ENV=production. */
  TURN_TIME_MS_OVERRIDE: z.coerce.number().int().positive().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function loadEnv(overrides: Partial<Record<keyof Env, string | number>> = {}): Env {
  const parsed = EnvSchema.safeParse({ ...process.env, ...overrides });
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${msg}`);
  }
  cached = parsed.data;
  return cached;
}

export function env(): Env {
  return cached ?? loadEnv();
}
