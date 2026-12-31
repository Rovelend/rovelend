// SPDX-License-Identifier: MIT
import { createPublicClient, defineChain, http, type PublicClient } from 'viem';
import type { Config } from './config.ts';

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;

export function chainOf(config: Config) {
  return defineChain({
    id: config.deployment.chainId,
    name: 'X Layer',
    nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
    contracts: { multicall3: { address: MULTICALL3 } },
  });
}

/** Connects and makes sure the RPC serves the chain the deployment file is for. */
export async function connect(config: Config): Promise<PublicClient> {
  const client = createPublicClient({
    chain: chainOf(config),
    transport: http(config.rpcUrl, { retryCount: 4, retryDelay: 300, timeout: 15_000 }),
  }) as PublicClient;
  const id = await client.getChainId();
  if (id !== config.deployment.chainId) {
    throw new Error(`RPC serves chain ${id}, the deployment is on ${config.deployment.chainId}`);
  }
  return client;
}

/** Runs `step` for ever, one at a time. Errors are reported and do not stop the loop. */
export async function loop(seconds: number, step: () => Promise<void>, onError: (error: unknown) => Promise<void>) {
  let stopping = false;
  let wake = () => {};
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      stopping = true;
      wake();
    });
  }
  while (!stopping) {
    try {
      await step();
    } catch (error) {
      await onError(error);
    }
    if (stopping) break;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, seconds * 1_000);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
