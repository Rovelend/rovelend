// SPDX-License-Identifier: MIT
import { fileURLToPath } from 'node:url';
import { createWallet } from './wallet.ts';

/** Run on the server. Shows the address only; the key stays in the settings file. */
const file = process.argv[2] ?? fileURLToPath(new URL('../../.env', import.meta.url));
try {
  console.log(`Bot wallet: ${createWallet(file)}\nThe key is in ${file}. Keep that file on this server and out of git.`);
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
