# PokerRoom

Private, invite-only **No-Limit Texas Hold'em cash games** for friends. Create a room, share the link, play in real time, and get an exact settlement at the end.

- The server deals every card, checks every action, and keeps the books.
- Your hole cards are sent only to you. They are encrypted at rest.
- Close the browser and come back: you rejoin the same seat with the same cards.
- At the end, every player's buy-ins, final chips and net result (in chips and in a currency equivalent) are calculated and verified against the ledger. You also get the fewest "who pays whom" transfers needed to settle up.

## Repository layout

| Path | What |
|---|---|
| `packages/engine` | Pure TypeScript poker engine: deck, crypto shuffle, 7-card evaluator, side pots, NLHE betting reducer |
| `packages/shared` | zod schemas, socket/REST types, integer currency formatting, settlement math |
| `apps/server` | Fastify + Socket.IO + Prisma/PostgreSQL; one serialized actor per room |
| `apps/web` | Next.js (App Router) + Tailwind + Radix/shadcn-style UI + Framer Motion |
| `docs/` | [Architecture](docs/ARCHITECTURE.md) and [house rules / policies](docs/HOUSE_RULES.md) |

## Local development

Requirements: Node 20+, Docker.

```bash
npm install
docker compose up -d db            # Postgres 16 on localhost:5434 (+ pokerroom_test database)

# Server config
cp apps/server/.env.example apps/server/.env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # paste into CARD_ENCRYPTION_KEY
npm run db:migrate -w apps/server  # creates tables

# Web config
cp apps/web/.env.example apps/web/.env.local

npm run dev:server                 # http://localhost:4000
npm run dev:web                    # http://localhost:3000
```

To play with yourself, open the app in several browser profiles or private windows. Each browser is a separate player.

## Tests

```bash
npm test -w packages/engine        # 79 unit + property tests (thousands of simulated hands)
npm test -w packages/shared        # settlement + currency + config validation
npm test -w apps/server            # 25 integration tests: real sockets + Postgres (uses pokerroom_test)
npx playwright install chromium    # once
npm run test:e2e -w apps/web       # 4 browser contexts play the full acceptance scenario
```

## Deployment

### 1. Database (Supabase or any managed Postgres)
Create a project and copy a **session-mode / direct** connection string (port 5432). The server uses interactive transactions, which the transaction-mode pooler on port 6543 does not support unless you add `?pgbouncer=true`.

### 2. Backend on Render
- New → Blueprint → select this repo (uses [`render.yaml`](render.yaml)), or create a Web Service manually:
  - Build: `npm ci && npm run build -w apps/server`
  - Pre-deploy: `npx prisma migrate deploy --schema apps/server/prisma/schema.prisma`
  - Start: `npm run start -w apps/server`
  - Health check: `/health`
- Environment:
  - `DATABASE_URL`: the Postgres URL
  - `CARD_ENCRYPTION_KEY`: 32 random bytes, base64. **Keep it secret and stable.** Changing it makes in-progress games unrecoverable.
  - `CORS_ORIGINS`: your Vercel URL, e.g. `https://pokerroom.vercel.app`
- Run **exactly one instance**. Room state lives in memory and is persisted to Postgres after every change. Free instances sleep when idle, which disconnects players, so use at least the Starter plan for game nights.

### 3. Frontend on Vercel
- Import the repo and set **Root Directory** to `apps/web`. Vercel detects Next.js and installs the npm workspace from the repo root.
- Environment: `NEXT_PUBLIC_API_URL=https://<your-render-service>.onrender.com`
- Deploy, then add the Vercel URL to `CORS_ORIGINS` on Render.

### Secrets
`.env` files are git-ignored. Only the `.env.example` templates belong in version control.

## How identity works
There are no passwords. A player picks a unique display name, and the server returns a long random device token that the browser stores (only its SHA-256 is kept server-side). A one-time **recovery code** is shown once, so the same name can be claimed on another device. Anyone who has your browser has your identity, which is an acceptable trade-off for a private friends' game.

## Known limitations
- Single server instance (in-memory room actors). Scaling out would need a Socket.IO Redis adapter and room-affinity routing.
- No dead-button or dead-blind tracking (moving button). Late joiners are dealt in without posting.
- No mucking at showdown: every player still in the hand shows their cards.
- Settlement is display-only. No payments are processed.
