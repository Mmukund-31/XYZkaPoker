# PokerRoom — Build Plan

## Context
Greenfield build in `c:\Users\mekal\OneDrive\Desktop\poker`. The directory is empty and not a git repo. Tools available: Node 24, npm 11, Docker 29. There is no local Postgres client, so Postgres runs in Docker. Goal: a private, invite-only, real-time No-Limit Texas Hold'em **cash game** for friends. The server is authoritative, and each session ends with an accurate settlement.

User decisions:
- **Chips:** virtual chips. The settlement report shows chips plus a currency equivalent set by the admin (e.g. 1 chip = ₹1). There is no payment processing.
- **Players:** minimum 2, maximum 10 seats.
- **Format:** cash game. Players can rebuy, sit out, and leave at any time, subject to the rules below.
- **Identity:** no passwords. The user enters a globally unique name. The server returns a long-lived device token that the browser stores, so the same browser keeps the same identity. A one-time recovery code, shown at sign-up, can claim the name on another device.
- **Settlement:** list each player's net P/L **and** a minimum set of "who pays whom" transfers.
- **Game continuation:** a closed browser or dropped connection can return to the same seat.
- Order: engine → multiplayer backend → frontend → accounting/settlement → testing/deploy. No git commits unless asked.

## Architecture (npm workspaces monorepo)
```
packages/engine   Pure TS poker engine. Zero I/O and RNG is injected, so it is deterministic in tests.
packages/shared   zod schemas + TS types for REST and socket contracts, plus currency/format helpers.
apps/server       Node + TS: Fastify REST, Socket.IO, Prisma/Postgres, room actors.
apps/web          Next.js App Router, Tailwind, shadcn/ui, Framer Motion, Lucide.
docs/             ARCHITECTURE.md (this plan expanded), HOUSE_RULES.md
docker-compose.yml  Postgres for dev/test.  render.yaml, .env.example, README.md, DEVELOPMENT_STATUS.md
```
- **Auth:** `POST /api/identity {name}` creates the user and returns `{token, recoveryCode}`. Only hashes are stored: SHA-256 for the token and argon2 for the recovery code. The token is kept in localStorage and sent as a `Bearer` header and in the Socket.IO `auth` handshake. This avoids the cross-site cookie problem between Vercel and Render. Names are case-insensitively unique and limited to 2–20 characters from `[A-Za-z0-9 _-]`. `POST /api/identity/recover` handles the recovery code.
- **Room actor:** each active room has an in-memory `RoomActor` with a serialized async queue. All commands (actions, join, rebuy, admin ops, timers) go through it one at a time, so there are no concurrent mutations. Assumes a single server instance (documented constraint for Render).
- **State flow:** client sends `{actionId(uuid), handId, stateVersion, type, amount?}`. The actor validates auth, turn, version and dedup, then runs `engine.apply()` and commits one DB transaction (GameEvent + ledger rows + encrypted state snapshot). Only then does it broadcast: a sanitized public state to the room channel and private hole cards to each player's personal channel `user:{id}`. If the DB commit fails, the action is rejected and the in-memory state rolls back to the previous snapshot.
- **Restart recovery:** on boot, load every session with status ACTIVE/PAUSED/ENDING and rebuild its actor from the latest snapshot. Snapshots store hole cards and the remaining deck encrypted with AES-256-GCM (`CARD_ENCRYPTION_KEY`). Turn timers restart with a fresh clock.
- **Continuation:** reconnecting with the same token re-joins the socket rooms. The server sends `room:sync` with the full public state, the player's own cards and the current version. Clients drop any update whose version is ≤ their current version and request a resync if they detect a gap. The dashboard shows a "Return to your game" banner (`GET /api/me/active-rooms`). `/room/[code]` reloads straight into the seat.

## Database (Prisma)
User(id, name unique, nameLower unique, avatarSeed, tokenHash unique, recoveryHash, createdAt)
PokerRoom(id, roomCode unique (10 characters, crypto base32), name, adminId→User, status LOBBY|ACTIVE|PAUSED|ENDING|ENDED, config Json (validated by zod), passwordHash?, createdAt)
RoomPlayer(id, roomId, userId, role ADMIN|PLAYER, seat?, status JOINED|READY|SEATED|SITTING_OUT|LEFT|REMOVED, joinedAt; unique(roomId,userId), unique(roomId,seat))
PokerSession(id, roomId unique, status, startedAt, endedAt, totalHands, stateVersion, snapshot Bytes (encrypted))
PlayerSession(id, sessionId, userId, totalBuyIns, currentStack, finalStack?, netResult?, rebuyCount, cashedOut bool; unique(sessionId,userId))
PokerHand(id, sessionId, handNumber, dealerSeat, communityCards, status, startedAt, completedAt; unique(sessionId,handNumber))
PlayerHand(id, handId, userId, encryptedHoleCards, totalContribution, status, shownAtShowdown bool, winnings)
TransactionLedger(id, sessionId, userId?, type BUY_IN|REBUY|BLIND|BET|CALL|RAISE|ALL_IN|POT_WIN|HAND_VOID_REFUND|CASH_OUT|FINAL_STACK, amount Int, potId?, handId?, createdAt; index(sessionId))
GameEvent(id, sessionId, handId?, seq, actionId? unique, eventType, payload Json (public only), createdAt; unique(sessionId,seq))
SessionSettlement(id, sessionId unique, totalBuyIns, totalFinalStacks, accountingVerified, discrepancy, rows Json, transfers Json, currency Json, finalizedAt)
SettlementCorrection(id, settlementId, reason, delta Json, createdById, createdAt): append-only audit trail.
Chip amounts are always `Int`. Currency is stored as an integer ratio `{code, minorPerChipNum, chipDen}` and only converted for display.

## Poker engine (`packages/engine`)
- `cards.ts`: 52-card deck and parse/format helpers. `shuffle.ts`: Fisher-Yates using `crypto.randomInt` (injectable `Rng`).
- `evaluator.ts`: best 5 of 7 cards by enumerating all 21 combinations with a 5-card ranker. The result is `{category, rankValue (comparable int), best5, label}`. It covers royal/straight flush, the wheel A-2-3-4-5, kickers and exact ties.
- `pots.ts`: builds the main pot and side pots from per-player total contributions and folded flags. Eligibility comes from contribution level. Contributions from folded players stay in the pot but those players cannot win. The odd chip goes to the first winner clockwise from the button (house rule).
- `game.ts`: a pure reducer `apply(state, command) → {state, events}`. Commands: `startHand`, `act(fold|check|call|bet|raise|allIn)`, `timeout`. It handles stages WAITING→PREFLOP→FLOP→TURN→RIVER→SHOWDOWN→COMPLETE, burn cards, button rotation that skips empty and sitting-out seats, and blinds including the heads-up rule (button posts the SB and acts first preflop). NL validation covers min bet = BB, min raise = last full raise size, and stack caps. A short all-in does not reopen betting for players who have already acted. A round closes when all active non-all-in players have acted and matched the bet. When everyone is all-in, the board runs out automatically. When all but one player folds, that player wins without showing cards. `legalActions(state, seat)` returns `{canCheck, toCall, minRaiseTo, maxRaiseTo}` for the UI.
- **Invariant check after every apply:** the sum of stacks plus the pot equals the chips at hand start, and no stack is negative.
- **Tests (Vitest + fast-check):** every hand category, wheel/broadway, kicker ordering, splits, ties, 2/3/4-way side pots, short all-in reopening, heads-up blinds, turn rotation, out-of-turn and double actions, and a property test that plays thousands of random complete hands and checks chip conservation and that no folded player wins.

## Cash-game rules (docs/HOUSE_RULES.md)
- Config: name, min players 2–10, max players 2–10 (default 2/10), private by default, optional password, buy-in (default 500), SB/BB (default 10/20), rebuys on/off, max rebuys (0 = unlimited), late join on/off, optional duration (shows a warning and suggests ending), optional blind escalation (applies at hand boundaries), stack presets (50/100/200 BB), turn timer (default 30 s), currency code and chip value. Settings are locked once the session starts. While paused, only blinds can change, and the change applies from the next hand.
- **Rebuy:** only between hands, when stack < buy-in, for the configured buy-in amount, up to the max rebuy count. Recorded as a REBUY ledger entry.
- **Late join:** players take a seat between hands and are dealt into the next hand with no dead blind (documented simplification).
- **Sit out / leave:** sitting out skips the player's deal. "Leave table" during a hand folds the player at their next turn, or immediately if folding is their only option. Their stack is cashed out after the hand (CASH_OUT, finalStack frozen). They can return and buy in again; the new buy-in adds to totalBuyIns.
- **Timeouts:** when the turn timer expires the player auto-checks if possible, otherwise auto-folds. A disconnected player gets one extra 30 s grace per hand. After 2 consecutive timed-out hands they are set to sitting out. Their chips are never removed.
- **Admin succession:** if the admin leaves, or stays disconnected for more than 5 min, the role passes to the longest-present connected player. Recorded as a GameEvent.
- **End game:** admin confirms → status ENDING → no new hands or rebuys. The current hand plays to completion, then the session is finalized. "Force end now" voids the current hand and refunds each player's contributions to it (HAND_VOID_REFUND ledger entries). Admin powers are start, pause/resume, remove a player in the lobby, and end. There is no access to cards or stacks.

## Accounting & settlement
- Each chip movement writes a ledger row in the same transaction as its GameEvent. A player's stack can be rebuilt from the ledger alone, and the server verifies the ledger against the actor state at every hand end.
- Finalize: freeze stacks, finalStack = stack + any earlier cash-outs, net = finalStack − totalBuyIns. Verify Σbuy-ins = Σfinal and Σnet = 0, and that the ledger-derived stacks match the actor stacks. If verification fails, the settlement is saved as `accountingVerified=false` with the discrepancy shown, the session is marked ENDED_UNVERIFIED, and nothing is auto-corrected.
- Transfers: greedy matching of the largest debtor with the largest creditor (at most n−1 transfers), shown in chips and currency.
- Settlement screen: table with Buy-ins, Final, Net (green/red), totals, biggest winner and loser, duration, hand count, transfers, Copy summary (text), Download (CSV + JSON), View history, Dashboard, New game. Rows are immutable once finalized; corrections go to SettlementCorrection only.

## Socket contract (zod-validated, rate-limited per socket)
Client→server: `room:join {code,password?}`, `room:ready`, `room:sit {seat}`, `room:leaveSeat`, `room:sitOut/sitIn`, `game:action {...}`, `game:rebuy {actionId}`, `admin:start|pause|resume|remove|end {force?}|updateConfig`, `room:resync`.
Server→client: `room:sync` (full), `room:state` (public delta+version), `hand:private {handId, cards}`, `hand:showdown`, `hand:result`, `session:ended {settlementId}`, `error {code,msg}`.
REST: identity, `POST /api/rooms`, `GET /api/rooms/:code` (public preview), `GET /api/me/active-rooms`, `GET /api/me/sessions`, `GET /api/sessions/:id` (history + settlement, participants only), `GET /api/sessions/:id/settlement.csv`.

## Frontend (apps/web)
Pages: `/` (name entry, or dashboard with Create/Join, a Return-to-game banner and recent games), `/create` (basic settings plus collapsible advanced), `/join` (code or link), `/room/[code]` (lobby → table → settlement in one route, driven by state), `/sessions/[id]` (history and settlement).
Table: charcoal background with an oval deep-green felt. Seats sit at elliptical positions, rotated so the viewing player is always at the bottom centre. Each seat shows avatar initials, name, stack, bet chip, D/SB/BB badges, a turn ring with countdown, and folded/all-in/away status. The centre shows the board and the pot plus side-pot pills. The action bar has Fold, Check/Call, Bet/Raise (slider + input + ½ pot, ¾ pot, pot and min buttons, with min/max shown) and All-in. Framer Motion animates the deal, board reveal, chips to pot and the winner glow; state is rendered from the server state only. On mobile the player's own cards and actions are pinned at the bottom with a compact seat strip. A minimal side sheet shows the hand log.

## Implementation phases
1. **Scaffold + docs:** workspaces, tsconfig strict, ESLint/Prettier, docker-compose, `docs/ARCHITECTURE.md` (this plan), `DEVELOPMENT_STATUS.md`.
2. **Engine + exhaustive tests.** Not done until all engine tests and the property tests pass.
3. **Server:** Prisma schema and migrations, identity, rooms REST, RoomActor, Socket.IO, persistence and snapshots, restart recovery, timers, succession. Integration tests use socket.io-client with 4 simulated players against a test Postgres.
4. **Frontend:** all pages wired to the real backend.
5. **Accounting/settlement:** ledger verification, finalize, transfers, reports, history.
6. **Testing/deploy:** Playwright with 4 browser contexts (consistent public state, each context sees only its own cards, disconnect/reload restores the seat, end game produces an identical settlement on all clients). Then render.yaml, Vercel notes, .env.example, README. Update DEVELOPMENT_STATUS.md after every phase.

## Risks
- A single-instance actor does not scale horizontally. This is acceptable for friends and documented; a fix would be a Redis adapter plus room-affinity routing.
- Render free tier sleeps, so the first connection is slow. The README suggests a paid instance or a keep-alive ping.
- localStorage token: anyone with access to the browser has the identity. The recovery code mitigates device loss. This is acceptable for a friends-only MVP.
- Snapshot/DB write latency on every action. It is a small write per action, which is fine at this scale.
- Hard engine edge cases: short all-in reopening and multi-way side pots. These are covered by targeted and property tests.

## Verification
- `npm run test -w packages/engine`: unit and property tests.
- `docker compose up -d db && npm run test -w apps/server`: integration tests, including a full 4-player session with all-ins, side pots, disconnect/reconnect, server restart mid-hand (actor rebuilt from snapshot) and end → settlement Σnet=0.
- `npx playwright test`: multi-context end-to-end run of the acceptance scenario (A creates a room with 500 buy-in and 10/20 blinds; B, C, D join; several hands; reload one player; A ends; all four see the same settlement).
- Manual run: `npm run dev` (web :3000, server :4000), open 4 browser profiles and play.
