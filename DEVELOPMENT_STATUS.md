# Development Status

_Last updated: 2026-11-28_

All 24 steps of the acceptance scenario pass automatically in a 4-browser Playwright test (see Phase 6).

## Phase 1: Scaffold & planning ✅
- npm workspaces monorepo: `packages/engine`, `packages/shared`, `apps/server`, `apps/web`. Strict TypeScript everywhere.
- `docker-compose.yml`: Postgres 16 on **port 5434** (5433 was taken on this machine), plus a `pokerroom_test` DB created by `scripts/init-test-db.sql`.
- Docs: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (approved plan), [docs/HOUSE_RULES.md](docs/HOUSE_RULES.md) (every edge-case policy).

## Phase 2: Poker engine ✅
- `packages/engine/src`: `cards.ts`, `rng.ts` (crypto Fisher–Yates), `evaluator.ts` (7-card, all 10 categories), `pots.ts` (side pots + odd-chip rule), `game.ts` (pure NLHE reducer).
- Tests: **79 passed**, including a property test of 400 random tables (2–10 players) × up to 40 hands, checking chip conservation, that folded players never win, and that pots are paid in full.

## Phase 3: Multiplayer backend ✅
- `apps/server`: Prisma schema + migration, Fastify REST, Socket.IO, `RoomActor` (serialized per room), `RoomRegistry` (lazy load, boot recovery, graceful drain).
- Each state change is one DB transaction (events + ledger + hands + AES-GCM snapshot). The broadcast happens only after commit, and the change is rolled back on failure.
- Game continuation: device token → same seat and same cards after a reconnect, a reload or a server restart.

## Phase 4: Frontend ✅
- `apps/web/src/app`: `/` (name entry, or dashboard with Create/Join, "Return to your game" banner and recent games), `/create`, `/room/[code]` (lobby → table → settlement), `/sessions/[id]` (settlement + hand history).
- Components: `PokerTable`, `Seat`, `ActionBar` (fold/check/call/bet/raise/all-in, slider, min/½/¾/pot/all-in presets, min/max shown), `TableScreen` (menu, host controls, end-game dialog with termination options, hand log, status banner), `Lobby` (invite link, readiness, admin settings/remove), `Settlement`.
- Responsive: on phones the table is a tall ellipse, and your own cards and actions sit at the bottom. Framer Motion animates dealing, board reveals, bets flying to the pot, the dealer button and winner highlights. Animations render from server state only.
- Production build: `next build` succeeds.

## Phase 5: Accounting & settlement ✅
- Signed ledger for every chip movement (`BUY_IN`, `REBUY`, `BLIND`, `BET`, `CALL`, `RAISE`, `ALL_IN`, `POT_WIN`, `HAND_VOID_REFUND`, `CASH_OUT`, `FINAL_STACK`).
- At every hand end the ledger balance is compared with each engine stack. At settlement the **persisted** ledger is re-summed and checked against stacks and buy-ins, and Σbuy-ins = Σfinal and Σnet = 0 are both verified.
- On a discrepancy the session is saved as `ENDED_UNVERIFIED` with notes and no transfers. It is never silently corrected.
- Minimal transfers ("who pays whom"), currency equivalent, Copy summary / CSV / JSON export, immutable settlement plus a `SettlementCorrection` audit table.

## Phase 6: Testing & deployment ✅
| Suite | Command | Result |
|---|---|---|
| Engine unit + property | `npm test -w packages/engine` | **79 / 79 passed** |
| Shared (settlement, currency, config) | `npm test -w packages/shared` | **9 / 9 passed** |
| Server integration (real sockets + Postgres) | `npm test -w apps/server` | **25 / 25 passed** (two consecutive clean runs) |
| E2E acceptance, 4 browser contexts | `npm run test:e2e -w apps/web` | **passed** (~28 s) |
| Typecheck, all 4 workspaces | `npm run typecheck` | clean |
| Server production bundle | `npm run build -w apps/server` | builds and serves `/health` |

Server integration coverage: identity and recovery, lobby, passwords, capacity, admin-only actions, private-card isolation in every payload, identical public state across clients, duplicate/stale/out-of-turn/malformed actions, an 8-hand game with button rotation and ledger reconciliation, all-in side pots, reconnect to the same seat and cards, a server restart mid-hand, the timeout policy, rebuy, leave + cash-out, admin succession, pause/resume, late join, end after hand, force end (void + refund), tampered-ledger detection, and CSV export plus access control.

Deployment: `render.yaml` (backend, single instance, `migrate deploy` before start), Vercel instructions (root `apps/web`), `.env.example` for both apps, README.

## Known issues / limitations
- Prisma refuses `migrate reset` when run by an AI agent, so test setup uses the non-destructive `migrate deploy` and truncates tables between tests.
- Single server instance by design (in-memory actors). Documented in the README.
- Moving button (no dead-blind tracking). No mucking at showdown. Late joiners post no blind.
- The admin-succession timer (5 min) and disconnect grace (30 s) are implemented but are exercised in tests only through the "admin leaves" path and `DISCONNECT_GRACE_MS=0`.
- Settlement avatars use a different colour seed than the table avatars (cosmetic).

## Next tasks (optional polish)
- Pre-action checkboxes ("check/fold" in advance) and sound cues.
- A UI for the host to record `SettlementCorrection` entries.
- Deploy to Render and Vercel with real credentials (needs the user's accounts).
