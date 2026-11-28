import { z } from 'zod';

const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const NAME_REGEX = /^[A-Za-z0-9 _-]{2,20}$/;
export const DisplayNameSchema = z
  .string()
  .trim()
  .regex(NAME_REGEX, 'Use 2-20 letters, numbers, spaces, - or _');

export const CurrencySchema = z.object({
  /** ISO-like currency code, display only. */
  code: z.string().trim().min(1).max(5).default('INR'),
  /** `chips` chips are worth `minorUnits` of the currency's minor unit (e.g. paise/cents). */
  chips: int(1, 1_000_000).default(1),
  minorUnits: int(0, 100_000_000).default(100),
});
export type CurrencyConfig = z.infer<typeof CurrencySchema>;

export const BlindEscalationSchema = z.object({
  everyMinutes: int(1, 240),
  /** New blinds = old blinds * percent / 100, rounded. 150 = +50%. */
  percent: int(101, 400),
});

export const RoomConfigSchema = z
  .object({
    roomName: z.string().trim().min(1, 'Room name is required').max(40),
    minPlayers: int(2, 10).default(2),
    maxPlayers: int(2, 10).default(10),
    visibility: z.enum(['private', 'public']).default('private'),
    buyIn: int(1, 100_000_000).default(500),
    smallBlind: int(1, 10_000_000).default(10),
    bigBlind: int(1, 10_000_000).default(20),
    allowRebuys: z.boolean().default(true),
    /** 0 = unlimited. */
    maxRebuys: int(0, 100).default(0),
    allowLateJoin: z.boolean().default(true),
    durationMinutes: int(10, 24 * 60).nullable().default(null),
    blindEscalation: BlindEscalationSchema.nullable().default(null),
    turnTimeSeconds: int(10, 180).default(30),
    currency: CurrencySchema.default({}),
  })
  .refine((c) => c.minPlayers <= c.maxPlayers, { message: 'Minimum players cannot exceed maximum', path: ['minPlayers'] })
  .refine((c) => c.bigBlind >= c.smallBlind, { message: 'Big blind must be at least the small blind', path: ['bigBlind'] })
  .refine((c) => c.buyIn >= c.bigBlind * 2, { message: 'Buy-in must be at least 2 big blinds', path: ['buyIn'] });
export type RoomConfig = z.infer<typeof RoomConfigSchema>;
export type RoomConfigInput = z.input<typeof RoomConfigSchema>;

export const CreateRoomSchema = z.object({
  config: RoomConfigSchema,
  password: z.string().min(1).max(64).optional(),
});

export const IdentitySchema = z.object({ name: DisplayNameSchema });
export const RecoverSchema = z.object({ name: DisplayNameSchema, recoveryCode: z.string().trim().min(8).max(64) });

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z2-9]{6,12}$/, 'Invalid room code');

// --- Socket payloads --------------------------------------------------------

export const JoinRoomPayload = z.object({ code: RoomCodeSchema, password: z.string().max(64).optional() });
export const SitPayload = z.object({ seat: int(0, 9) });
export const ReadyPayload = z.object({ ready: z.boolean() });

export const ActionTypeSchema = z.enum(['fold', 'check', 'call', 'bet', 'raise', 'allIn']);
export const GameActionPayload = z.object({
  actionId: z.string().uuid(),
  handNumber: int(1, 10_000_000),
  version: int(0, Number.MAX_SAFE_INTEGER),
  action: ActionTypeSchema,
  amount: int(0, 1_000_000_000).optional(),
});
export type GameActionInput = z.infer<typeof GameActionPayload>;

export const ActionIdPayload = z.object({ actionId: z.string().uuid() });
export const RemovePlayerPayload = z.object({ userId: z.string().min(1).max(64) });
export const EndSessionPayload = z.object({ force: z.boolean().default(false) });
export const UpdateConfigPayload = z.object({ config: RoomConfigSchema });
export const UpdateBlindsPayload = z.object({ smallBlind: int(1, 10_000_000), bigBlind: int(1, 10_000_000) });
