# Rovelend

USDG lending on X Layer (chain 196) where money leaves only with two approvals: the user's wallet and an ML-DSA-65
(FIPS 204) signature, checked on chain by X Layer's post-quantum precompile.

**Status:** live on X Layer with low limits. Not audited. Website: https://rovelend.xyz · X: https://x.com/rovelend_xyz ·
Telegram: https://t.me/+A1qOwM1tcoZjODZi

Submitted to the X Layer Post-Quantum Hackathon on 31 December 2026. Not affiliated with or endorsed by OKX.

| Contract | Address on X Layer |
|---|---|
| LendingPool | `0x8747cF7c913B63129543B97811dB7268a88072bC` |
| OracleRouter | `0xFb385f27402D7F748cC437b1b8D8A9F6b8fF4d3D` |
| QuantumAccountFactory | `0xa697f6cF9DE51dF6077F5FAe5296e43E25562BFd` |
| QuantumAdmin | `0x95563B53d5f0e67d60Afc1b2e8ff3EAB458e2C38` |
| TimelockController (48 h) | `0x4b9Ac7632cfd67c9d64B94d9119d3220EC6B5dF5` |
| RevenueRouter | `0xe05333E9CF18f0BEDCEAB8cD66B139a72d142b57` |
| LiquidationExecutor | `0x588131ed2DF91b2EeA64Bb467dF02FD9727B8E4C` |

The ROVELEND token is `0x27C83Eb365Cda80226066D9d7C2DF1C9e2DE9884`. The protocol does not use it, and it gives no claim on
deposits, protocol revenue or votes.

`node scripts/check.mjs` compares the live contracts with this code.

## Contracts

| Contract | Role |
|---|---|
| `QuantumAccount` | One per user. Holds the deposit, collateral and debt. Supplying and repaying need the wallet; withdrawing, borrowing and taking collateral back need both keys |
| `QuantumAccountFactory` | Makes the accounts |
| `QuantumAdmin` | Two-key administrator. Its proposals still wait 48 hours in the timelock |
| `LendingPool` and the rest | Isolated markets, two price sources, liquidation, revenue |

## Liquidation bot

`keeper/` holds the bot and a monitor. **The bot is not running on X Layer yet.** The live executor has no operator, so it
refuses every call until the administrator names one through `QuantumAdmin` with both keys. Anybody else can still call
`liquidate` on the pool directly.

The bot is tested on a local fork against the live contracts and two-key accounts. It sends nothing unless `DRY_RUN=false`
and `ALLOW_MAINNET=true` are set. By default it skips a liquidation that earns less than 1 USDG after gas
(`MIN_PROFIT_USDG`), so very small loans can stay open below the limit. How to run it: [keeper/README.md](keeper/README.md).

## Website

`web/` is a Next.js site in English and Chinese. Without the addresses in `web/.env.example` it runs as a preview that
offers no transactions. The second key is made and used in the browser only.

```bash
cd web && npm ci && npm run dev
```

## What the second key does not protect

- X Layer itself, USDG, the price feeds and ordinary wallets still use classical signatures.
- The guardian, which can pause and lower limits, is an ordinary key.
- The pool also accepts ordinary wallets directly. Only positions held in a `QuantumAccount` have two keys.
- With recovery on, a stolen wallet can start replacing the key; the owner has 14 to 365 days to cancel it.
- Bugs, bad debt, or both keys stolen together. A lost wallet locks the money for good.

## Tests

```bash
npm ci && npm run contracts:setup && npm run contracts:build
npm run contracts:test        # Foundry has no ML-DSA precompile, so these use a stand-in
npm run contracts:test:fork   # real X Layer state
cd keeper && npm ci && npm run test:live   # real signatures and the real precompile, read-only
```

## Security

Please report problems privately: [SECURITY.md](SECURITY.md).

## Origin

The pool, oracles and liquidation bot build on earlier open-source code under the MIT license. The two-key contracts are
new. See [LICENSE](LICENSE).
