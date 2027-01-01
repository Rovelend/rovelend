// SPDX-License-Identifier: MIT
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const LINE = /^KEEPER_PRIVATE_KEY=(.*)$/m;

/** Makes the bot's wallet and writes its key into the settings file, readable by its owner only. Returns the address. */
export function createWallet(file: string): Address {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (LINE.exec(text)?.[1]?.trim()) throw new Error('The settings file already holds a key. Nothing was changed.');
  const key = generatePrivateKey();
  const line = `KEEPER_PRIVATE_KEY=${key}`;
  const next = LINE.test(text) ? text.replace(LINE, line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
  writeFileSync(`${file}.tmp`, next, { mode: 0o600 });
  chmodSync(`${file}.tmp`, 0o600);
  renameSync(`${file}.tmp`, file);
  return privateKeyToAccount(key).address;
}
