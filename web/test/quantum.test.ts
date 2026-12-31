// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hexToBytes, keccak256 } from 'viem';
import { KeyFileProblem, type KeyOwner, createKeyFile, keyHashOf, openKeyFile, sign } from '../src/lib/quantum.ts';

const owner: KeyOwner = { chainId: 196, account: '0x000000000000000000000000000000000000c001', owner: '0x000000000000000000000000000000000000c002' };
const password = 'correct horse battery';
const fails = (code: string) => (e: unknown) => e instanceof KeyFileProblem && e.code === code;

test('a key file opens only with its password, for its account, unchanged', async () => {
  const { text, keyHash } = await createKeyFile(owner, password);
  const key = await openKeyFile(owner, text, password);
  assert.equal(keyHashOf(key), keyHash);
  assert.equal(hexToBytes(key.publicKey).length, 1_952);

  await assert.rejects(openKeyFile(owner, text, password + ' '), fails('badPassword'));
  await assert.rejects(openKeyFile({ ...owner, account: owner.owner }, text, password), fails('otherAccount'));
  await assert.rejects(openKeyFile({ ...owner, chainId: 1 }, text, password), fails('otherAccount'));
  await assert.rejects(openKeyFile(owner, 'not a file', password), fails('badFile'));
  const relabelled = JSON.stringify({ ...JSON.parse(text), account: owner.owner });
  await assert.rejects(openKeyFile({ ...owner, account: owner.owner }, relabelled, password), fails('badPassword'));
  const weak = JSON.stringify({ ...JSON.parse(text), iterations: 1 });
  await assert.rejects(openKeyFile(owner, weak, password), fails('badFile'));
  await assert.rejects(createKeyFile(owner, 'short'));
});

test('the file does not contain the key, and two files differ', async () => {
  const [a, b] = await Promise.all([createKeyFile(owner, password), createKeyFile(owner, password)]);
  assert.notEqual(a.keyHash, b.keyHash);
  assert.deepEqual(Object.keys(JSON.parse(a.text)), ['type', 'version', 'chainId', 'account', 'owner', 'keyHash', 'kdf', 'iterations', 'salt', 'cipher', 'iv', 'data']);
});

test('signatures verify and have the length the contract wants', async () => {
  const key = await openKeyFile(owner, (await createKeyFile(owner, password)).text, password);
  const digest = keccak256('0x01');
  const signature = hexToBytes(sign(key, digest));
  assert.equal(signature.length, 3_309);
  assert.ok(ml_dsa65.verify(signature, hexToBytes(digest), hexToBytes(key.publicKey)));
});
