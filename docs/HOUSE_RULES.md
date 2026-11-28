# PokerRoom House Rules & Policies

These are the documented engineering decisions for edge cases. The server enforces all of them.

## Game format
- No-Limit Texas Hold'em **cash game**, 2–10 seats.
- Chips are virtual. The admin sets a currency equivalent (e.g. `1 chip = ₹1`). Settlement shows chips and currency. There is no payment processing.

## Dealing
- 52-card deck shuffled with an unbiased Fisher–Yates driven by Node's `crypto.randomInt`.
- Hole cards are dealt one at a time, starting left of the button. One card is burned before the flop, the turn and the river.
- **Moving button:** the button advances to the next seat with an active player. There are no dead buttons or dead blinds.
- **Heads-up:** the button posts the small blind and acts first pre-flop. The big blind acts first after the flop.
- A player who can't cover a blind posts what they have and is all-in. The amount to call pre-flop is still the full big blind.

## Betting (No-Limit)
- Minimum bet is the big blind. The minimum raise equals the size of the last full bet or raise on that street.
- An all-in for less than a full raise does **not** reopen betting for players who already acted. They may only call or fold, unless the combined raises since their last action add up to a full raise.
- A player can always go all-in. A short all-in bet or raise is allowed.
- When no further betting is possible (everyone else is all-in), the remaining board is dealt without action.

## Pots
- Pots are built from each player's total contribution for the hand. Every chip lands in exactly one pot layer.
- Folded players' chips stay in the pot, but folded players can never win.
- An uncalled excess forms a pot that only the bettor is eligible for, so it is returned to them.
- **Odd chips:** in a split pot, leftover chips go one at a time to the winners in clockwise order, starting from the first seat left of the button.
- At showdown every player still in the hand shows their cards. There is no mucking.

## Timeouts & disconnections
- Each turn has a timer (default 30 s, configurable 10–180 s). On expiry the player **checks if possible, otherwise folds**.
- A player who is disconnected when their timer expires gets **one extra 30-second grace period per hand** before the policy applies.
- After **2 consecutive timeouts** the player is set to *sitting out*. They keep their chips and can sit back in at any time.
- Players disconnected for more than 15 s when a new hand is about to start are **automatically sat out**. They sit back in automatically when they reconnect.
- **Game continuation:** identity is tied to the browser through a device token. Reopening the room link (or the "Return to your game" banner on the dashboard) puts the player back in the same seat with the same cards.

## Cash-game rules
- **Buy-in:** taking a seat costs the configured buy-in, recorded as a `BUY_IN` ledger entry.
- **Rebuy:** allowed when rebuys are enabled, the stack is below the buy-in, and the player is under the maximum rebuy count (0 means unlimited). A rebuy adds one full buy-in. If a hand is in progress, the rebuy is applied right after the hand ends.
- **Late join:** if enabled, a new player gets a free seat and is dealt in from the next hand. No dead blind is posted.
- **Leaving:** a player who leaves mid-hand is folded when the action reaches them. They are cashed out when the hand ends. Their chips are banked (`CASH_OUT`) and count toward their final balance. They may come back later with a new buy-in, which adds to their total buy-ins.
- **Sit out:** sitting out skips being dealt in. The player keeps their seat and chips.

## Admin powers
- Can: configure the room (lobby only), start, pause or resume between hands, change blinds while paused (applies from the next hand), remove a player in the lobby, and end the session.
- Cannot: see cards, change stacks, or influence dealing or results.
- **Succession:** if the admin leaves, or stays disconnected for 5 minutes, the admin role passes to the longest-present connected player (or the longest-present player if nobody else is connected).

## Ending a session (termination policy)
- **End after this hand** (default): no new hands or rebuys. The current hand plays to completion, then the session is settled.
- **End now (force):** the current hand is **voided**, every chip committed to it is refunded (`HAND_VOID_REFUND`), and the session is settled immediately.
- Settlement: final chips = table stack + chips banked when leaving. Net = final chips − total buy-ins.
- The settlement is marked **verified** only if Σ buy-ins = Σ final chips, Σ net = 0, and the persisted ledger reproduces every player's stack and buy-ins. If any check fails, the session is saved as `ENDED_UNVERIFIED` with the discrepancy listed, and no payment transfers are suggested. Nothing is auto-corrected.
- Settlements are immutable. Corrections can only be appended to `SettlementCorrection`.
- Suggested transfers use a greedy method that matches the largest debtor with the largest creditor, giving at most n−1 transfers.

## Room becoming empty
- Hands are not dealt unless at least two seated players are active, meaning not sitting out and not auto-sat-out because they're disconnected. An empty room waits indefinitely and nothing is lost.

## Restarts
- Every state change is committed to PostgreSQL in one transaction: the event log, ledger rows, and an AES-256-GCM encrypted snapshot of the runtime state. After a restart, rooms with live sessions are reloaded from their snapshots and turn timers restart with a fresh clock.
