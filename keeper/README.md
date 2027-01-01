# Running the bot and the monitor

Two programs, one server. The **liquidator** repays loans that are no longer covered. The **monitor** sends warnings:
stale prices, loans nobody liquidates, a silent bot, an empty gas wallet, and every change of administration.

## 1. Watch only

Needs a Linux server with Docker that stays on. Nothing is signed and no key exists yet.

```bash
git clone https://github.com/Rovelend/rovelend.git && cd rovelend
cp .env.example .env && chmod 600 .env
```

Set `ALERT_WEBHOOK_URL` in `.env` (Slack, Discord or Telegram). `PING_URL` is called after every good round of the monitor:
use a service that warns you when the calls stop, because a server that is down cannot send a warning itself. Then:

```bash
cd keeper && docker compose up -d --build && docker compose logs -f
```

The first round reads all blocks since the launch and takes a few minutes. It also reports the events of the deployment
once. After that the liquidator logs a `Round` line every few seconds, and `Dry run: would liquidate` when it would act.

Without Docker: Node 22.18 or newer, `npm ci --omit=dev`, then `npm run liquidator` and `npm run monitor` under a
supervisor that restarts them.

## 2. Going live

1. **Second key of the administrator**, once, on the administrator's own computer, from the repository root (after
   `npm ci` in `web/`; it also needs Foundry's `cast`): `node scripts/admin.mjs link --recovery-days 30`. Keep two copies of
   the key file.
2. **Bot wallet**, on the server: `node src/wallet-main.ts` in `keeper/` (or the line below). It writes a new key into
   `.env` and shows only the address. Send it a little OKB for gas and nothing else.
3. **Permission**, on the administrator's computer: `node scripts/admin.mjs operator <address of the bot wallet>`
4. In `.env` set `DRY_RUN=false` and `ALLOW_MAINNET=true`, then `docker compose up -d`.

```bash
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD/..:/settings" rovelend-keeper node src/wallet-main.ts /settings/.env
```

The profit goes to the administrator contract, never to the bot wallet. A stolen bot key can waste gas but cannot take
funds from the pool. `node scripts/admin.mjs operator 0x0000000000000000000000000000000000000000` switches the bot off.

## What it does not cover

- It skips liquidations that earn less than `MIN_PROFIT_USDG` after gas.
- It needs the RPC in `KEEPER_RPC_URL`. The public one can be slow or refuse requests.
- One bot is one point of failure. Anybody else may call `liquidate` on the pool.
