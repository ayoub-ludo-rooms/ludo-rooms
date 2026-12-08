# Ludo Rooms - Stage 1
Online multiplayer Ludo with rooms, chat and bots. No dependencies, needs Node 18+.

    node server.js        # http://localhost:3000  (PORT env to change)
    npm test              # rules tests + a full 4-player game through the server

Create a room, share the 5-letter code/link, add bots or friends (2-4 players), Start.
Rules: 6 to leave base, 6/capture/home = extra turn, three 6s lose the turn, exact roll to finish, stars + start squares are safe.

## What is built
Rooms + Ludo + chat + bots; accounts (username/password, email code, phone code worldwide in E.164, Facebook login); friends; public rooms; WebRTC voice; coins wallet (500 welcome coins, daily bonus, daily tasks); gifts with animations (roses to golden lion) plus frames/bubbles/themes as gifts; shop + backpack; levels (play, wealth, charm), VIP 1-5, medals, CP couples; stake rooms (100-5000 coins, winner takes 90%, 10% house); agent system (apply, admin approves, agents sell coins to users); reports, word filter, ban, admin panel; PWA (installable on Android/iOS home screen).

## Configuration (env vars)
| Var | Purpose |
|---|---|
| PORT, DATA_DIR | port, where data.json lives |
| ADMIN_USERS | comma list of usernames that get the admin panel |
| DEV_CODES=1 | TEST ONLY: show email/SMS codes on screen instead of sending |
| PAYMENTS_TEST=1 | TEST ONLY: coin packs credit instantly with no payment |
| MAIL_PROVIDER=brevo, BREVO_KEY, MAIL_FROM | real email codes (Brevo free tier) |
| SMS_PROVIDER=twilio, TWILIO_SID, TWILIO_TOKEN, TWILIO_FROM | real SMS codes (Twilio, paid per SMS, works in all countries) |
| FB_APP_ID, FB_APP_SECRET | Facebook login (free Facebook developer app) |
| PAYMENT_PROVIDER | real coin purchases: needs createCheckout + webhook wired in server.js (not wired) |
| ALLOW_DIAMOND_EXCHANGE=1 | OFF by default: lets users send gift earnings (diamonds) to agents |
| TURN_MS | idle seconds before a human turn is auto-played (default 25000) |

## Money rules in the code
- No code moves or pays real money. Coin purchase is gated until a payment provider is wired.
- Coins won in stake rooms are locked: they cannot be gifted or sent to agents, and there is no route from them to cash.
- Gift earnings are diamonds (70% of gift value). Their exchange with agents is a switch that is OFF.
- Agents sell coins to users; the cash side happens outside the app.

## Free hosting (Render)
Push this folder to a GitHub repo, then on render.com: New > Blueprint (uses render.yaml), Free plan. https URL needed for the mic.
Free-tier limits: sleeps after 15 min idle, and data.json is wiped on restart (a free database is needed before real users).
