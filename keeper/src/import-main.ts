// SPDX-License-Identifier: MIT
import { readFileSync, writeFileSync } from 'node:fs';
import { parseDeployment } from './config.ts';
import { XLAYER_GAS_ASSET, XLAYER_MARKETS } from './xlayer.ts';

/** Turns the deploy script's output into the file the bot, the monitor and the website need. */
const at = (name: string) => new URL(`../deployments/${name}`, import.meta.url);
const { symbols, ...addresses } = JSON.parse(readFileSync(at('xlayer-raw.json'), 'utf8'));
const deployment = { ...addresses, gasAsset: XLAYER_GAS_ASSET, markets: XLAYER_MARKETS.filter((m) => symbols.includes(m.symbol)) };
if (deployment.markets.length !== symbols.length) throw new Error('unknown market in the deployment');
parseDeployment(deployment);
writeFileSync(at('xlayer.json'), JSON.stringify(deployment, null, 2));
console.log(`keeper/deployments/xlayer.json written. For the website:
NEXT_PUBLIC_POOL=${addresses.pool}
NEXT_PUBLIC_ROUTER=${addresses.router}
NEXT_PUBLIC_FACTORY=${addresses.accountFactory}
NEXT_PUBLIC_MARKETS=${symbols.join(',')}`);
