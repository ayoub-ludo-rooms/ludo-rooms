# Ludo Rooms

Online Ludo with voice rooms, chairs, gifts and a coin wallet. Stage 2.

Live: https://ludo-rooms-grcf.onrender.com

## What is in this stage

- **Accounts.** Sign up and sign in with a username and password (scrypt hashes), or with a
  one-time code sent to an email address or a phone number. In this trial `DEV_CODES=1` shows the
  code on screen instead of sending a message, so both flows work end to end without a mail or SMS
  provider. Facebook login is wired but off until an app id and secret exist.
- **Persistent storage.** Users, sessions, coins, rooms, chairs, seats and a game in progress are
  written to Postgres (`DATABASE_URL`) in one transaction per change. Without `DATABASE_URL` the
  server falls back to a JSON file, which is what local development and `npm test` use.
- **Room types.** Ludo, Dominoes, Truth or Dare and language exchange. The type is chosen when the
  room is created and shown in the public room list; the host picks 8 to 20 chairs either way.
- **Dominoes.** Double-six set, 2 or 4 players, draw from the boneyard, pass, blocked board scored by
  pips, bot plays idle turns. Runs on the same seats, stake escrow and coin awards as Ludo.
- **Truth or Dare.** Any seated player draws a bilingual card (truth or dare) into the room, which
  shows on a card panel and in the chat for the voice room to act on.
- **Language exchange.** A room is created for a language pair (Arabic with English, French, Spanish
  or Turkish) and players draw bilingual conversation topics.
- **Ludo.** Four players, four pieces each, dice, six grants another roll, three sixes loses the
  turn, capture on the track, safe squares, home column, win detection, rematch, and a bot that
  plays the turn for anyone who is disconnected.
- **Voice.** WebRTC mesh between the players sitting in chairs, signalled through the app
  (`/api/voice`, `/api/signal`). Audio is peer to peer; the server only relays SDP and ICE.
- **Economy.** Coins, diamonds, VIP, medals, shop items, daily reward, tasks, CP and bonds.
  Stake rooms hold coins in escrow and pay the winner. Gift diamonds can be exchanged with an
  agent only when `ALLOW_DIAMOND_EXCHANGE=1`, which is off. There is no cash-out and no real money
  anywhere: `PAYMENTS_TEST=1` gives a fake coin pack, and the payment provider hook is a stub.

## Run it

```bash
npm install
npm test                 # end-to-end test, file storage
DATABASE_URL=postgres://... node server.js
```

Environment:

| Variable | Meaning |
| --- | --- |
| `PORT` | HTTP port, default 3000 |
| `DATABASE_URL` | Postgres connection string. Empty means a JSON file in `DATA_DIR`. |
| `DATA_DIR` | Where the JSON fallback lives, default the repo directory |
| `ADMIN_USERS` | Comma separated usernames that see the admin panel |
| `DEV_CODES` | `1` shows email and SMS codes on screen instead of sending them |
| `PAYMENTS_TEST` | `1` enables the fake coin pack |
| `ALLOW_DIAMOND_EXCHANGE` | `1` lets gift diamonds move to an agent. Off by default. |
| `TURN_MS` / `BOT_MS` | Turn timers in milliseconds |

## API

`POST /api/register`, `/api/login`, `/api/me`, `/api/friend`, `/api/rooms`, `/api/create`,
`/api/join`, `/api/start`, `/api/roll`, `/api/move`, `/api/chat`, `/api/gift`, `/api/sit`,
`/api/stand`, `/api/invite`, `/api/invreply`, `/api/dom/play`, `/api/dom/draw`, `/api/dom/pass`, `/api/card`, `/api/voice`, `/api/mute`, `/api/signal`,
`/api/poll`, `/api/eco/*`, `/api/admin/*`, `/api/auth/*`. `GET /api/health` reports the storage
backend and how many users, sessions and rooms are loaded.

## Still a stub

- Real email and SMS delivery (needs a provider key).
- Facebook login (needs an app id and secret).
- Real payments, and any cash-out. Both are deliberately not built.
