// SPDX-License-Identifier: MIT
import { parseEther } from 'viem';
import { Alerts, ping, webhook } from './alerts.ts';
import { connect, loop } from './chain.ts';
import { loadConfig } from './config.ts';
import { hide, log, reason } from './log.ts';
import { Monitor } from './monitor.ts';
import { PositionBook } from './positions.ts';

try {
  // The monitor never sends transactions, so the bot's key and live switch are not even looked at.
  const config = loadConfig({ ...process.env, DRY_RUN: 'true', KEEPER_PRIVATE_KEY: undefined });
  hide(config.rpcUrl);
  hide(config.webhookUrl);
  hide(config.pingUrl);
  const client = await connect(config);
  const alerts = new Alerts(config.webhookUrl ? webhook(config.webhookUrl) : undefined, config.alertRepeatSeconds);
  const book = new PositionBook(client, config.deployment, config.logRange, `${config.stateDir}/monitor`);
  const monitor = new Monitor(client, config, book, alerts, {
    maxUtilization: config.maxUtilization,
    unhealthySeconds: 300,
    liquidatorSilentSeconds: Math.max(300, config.pollSeconds * 5),
    minOperatorGas: parseEther(String(config.minOperatorGas)),
  });
  log('info', 'Monitor started', { chain: config.deployment.chainId, webhook: Boolean(config.webhookUrl) });
  let failures = 0;
  await loop(
    config.pollSeconds,
    async () => {
      await monitor.run();
      if (failures >= 3) await alerts.once({ key: 'monitor', severity: 'info', message: 'Monitor works again' });
      failures = 0;
      if (config.pingUrl) await ping(config.pingUrl);
    },
    async (error) => {
      failures += 1;
      log('error', 'Monitor round failed', { failures, reason: reason(error) });
      // One failed request is noise; three rounds in a row mean nobody is watching.
      if (failures === 3) {
        await alerts.once({ key: 'monitor', severity: 'critical', message: `Monitor is blind: ${reason(error)}` });
      }
    },
  );
  log('info', 'Monitor stopped');
} catch (error) {
  log('error', 'Monitor could not start', { reason: reason(error) });
  process.exitCode = 1;
}
