// SPDX-License-Identifier: MIT
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Hex } from 'viem';
import { Alerts, webhook } from './alerts.ts';
import { connect, loop } from './chain.ts';
import { loadConfig } from './config.ts';
import { Liquidator } from './liquidator.ts';
import { hide, log, reason } from './log.ts';
import { PositionBook } from './positions.ts';
import { JsonFile } from './state.ts';

/** Only needed to simulate before an executor is deployed. */
function executorBytecode(): Hex | undefined {
  try {
    const path = new URL('../../contracts/out/LiquidationExecutor.sol/LiquidationExecutor.json', import.meta.url);
    return JSON.parse(readFileSync(path, 'utf8')).bytecode.object;
  } catch {
    return undefined;
  }
}

try {
  const config = loadConfig();
  hide(config.rpcUrl);
  hide(config.webhookUrl);
  hide(config.privateKey);
  const client = await connect(config);
  const alerts = new Alerts(config.webhookUrl ? webhook(config.webhookUrl) : undefined, config.alertRepeatSeconds);
  const book = new PositionBook(client, config.deployment, config.logRange, config.stateDir);
  const bot = new Liquidator(client, config, book, alerts, executorBytecode());
  const heartbeat = new JsonFile<{ at: number }>(join(config.stateDir, 'liquidator-heartbeat.json'));
  await bot.check();
  log('info', config.dryRun ? 'Liquidator started in dry-run mode' : 'Liquidator started LIVE', {
    chain: config.deployment.chainId,
    pool: config.deployment.pool,
  });
  await loop(
    config.pollSeconds,
    async () => {
      await bot.run();
      heartbeat.write({ at: Date.now() });
      await alerts.update([]);
    },
    (error) => alerts.update([{ key: 'liquidator-round', severity: 'warning', message: `Liquidator round failed: ${reason(error)}` }]),
  );
  log('info', 'Liquidator stopped');
} catch (error) {
  log('error', 'Liquidator could not start', { reason: reason(error) });
  process.exitCode = 1;
}
