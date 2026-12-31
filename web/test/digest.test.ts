// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Hex } from 'viem';
import { type KeyOwner, actions, digestOf } from '../src/lib/quantum.ts';

/** test/digests.json holds messages that QuantumAccount passed to the signature verifier on a local fork of X Layer. */
const { owner, cases } = JSON.parse(readFileSync(new URL('./digests.json', import.meta.url), 'utf8')) as {
  owner: KeyOwner;
  cases: { name: keyof typeof actions; args: string[]; keyHash: Hex; nonce: number; digest: Hex }[];
};

test('the site signs exactly what the contract checks', () => {
  assert.deepEqual([...new Set(cases.map((c) => c.name))].sort(), Object.keys(actions).sort());
  for (const c of cases) {
    const args = c.args.map((a) => (/^\d+$/.test(a) ? BigInt(a) : a));
    assert.equal(digestOf(owner, c.keyHash, BigInt(c.nonce), (actions[c.name] as (...a: unknown[]) => Hex)(...args)), c.digest, c.name);
  }
});
