# Security

Rovelend is live on X Layer with low limits and has **not been audited**.

## Reporting a problem

Please do not open a public issue for anything that could put money at risk.

1. Use **Security → Report a vulnerability** on this repository. Only the maintainer sees the report.
2. If that does not work, send a direct message to https://x.com/rovelend_xyz saying only that you have a security report.

Useful in a report: the contract or page, the steps, and what an attacker gains. Please test on a local fork and never
against other people's accounts. There is no bug bounty programme at the moment.

Nobody from Rovelend will ever ask for a private key, a recovery phrase, a key file or its password.

## In scope

- The contracts in `contracts/src`, at the addresses listed in [README.md](README.md)
- The website https://rovelend.xyz and its code in `web/`
- The liquidation bot and the monitor in `keeper/`

## Known limits

These are design limits, listed in the README under "What the second key does not protect". X Layer, USDG, the price feeds
and ordinary wallets use classical signatures. The guardian is an ordinary key.

## What can be done in an emergency

The guardian can pause new loans and deposits at once and can lower limits. Repaying stays open, and so does withdrawing
as far as there is free USDG. Everything else goes through the two-key administrator and a 48 hour delay. The contracts cannot be upgraded.
