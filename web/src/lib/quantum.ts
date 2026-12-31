// SPDX-License-Identifier: MIT
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { type Address, type Hex, bytesToHex, encodeAbiParameters, getAddress, hexToBytes, isAddressEqual, keccak256, stringToHex } from 'viem';

/**
 * The second key of an account. It is made in the browser and leaves it only inside a file that the user's
 * password encrypts. The site stores neither the key nor the file.
 */
export interface QuantumKey {
  publicKey: Hex;
  secretKey: Uint8Array;
}

export interface KeyOwner {
  chainId: number;
  /** The two-key contract account. */
  account: Address;
  /** The wallet that owns it. */
  owner: Address;
}

export const MIN_PASSWORD = 12;
const ITERATIONS = 600_000;
const TYPE = 'rovelend-quantum-key';

export type KeyFileError = 'badFile' | 'badPassword' | 'otherAccount';
export class KeyFileProblem extends Error {
  code: KeyFileError;
  constructor(code: KeyFileError) {
    super(code);
    this.code = code;
  }
}

const fromSeed = (seed: Uint8Array): QuantumKey => {
  const pair = ml_dsa65.keygen(seed);
  return { publicKey: bytesToHex(pair.publicKey), secretKey: pair.secretKey };
};
export const keyHashOf = (key: { publicKey: Hex }) => keccak256(key.publicKey);

async function cipherKey(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Ties the readable part of the file to the encrypted part, so that neither can be swapped. */
const label = (o: KeyOwner, keyHash: Hex) =>
  new TextEncoder().encode([TYPE, 1, o.chainId, getAddress(o.account), getAddress(o.owner), keyHash].join('|'));

export async function createKeyFile(owner: KeyOwner, password: string): Promise<{ text: string; keyHash: Hex }> {
  if (password.length < MIN_PASSWORD) throw new Error('Password too short');
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyHash = keyHashOf(fromSeed(seed));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(owner, keyHash) }, await cipherKey(password, salt, ITERATIONS), seed);
  seed.fill(0);
  const file = {
    type: TYPE, version: 1, chainId: owner.chainId, account: getAddress(owner.account), owner: getAddress(owner.owner), keyHash,
    kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: bytesToHex(salt), cipher: 'AES-256-GCM', iv: bytesToHex(iv), data: bytesToHex(new Uint8Array(data)),
  };
  return { text: JSON.stringify(file, null, 2), keyHash };
}

export async function openKeyFile(owner: KeyOwner, text: string, password: string): Promise<QuantumKey> {
  let f: { chainId: number; account: Address; owner: Address; keyHash: Hex; iterations: number; salt: Hex; iv: Hex; data: Hex };
  let parts: Uint8Array[];
  try {
    const raw = JSON.parse(text);
    if (raw.type !== TYPE || raw.version !== 1 || !(raw.iterations >= ITERATIONS && raw.iterations <= 5_000_000)) throw new Error();
    f = raw;
    parts = [f.salt, f.iv, f.data].map((h) => hexToBytes(h));
    getAddress(f.account);
    getAddress(f.owner);
  } catch {
    throw new KeyFileProblem('badFile');
  }
  if (f.chainId !== owner.chainId || !isAddressEqual(f.account, owner.account) || !isAddressEqual(f.owner, owner.owner)) throw new KeyFileProblem('otherAccount');
  let seed: Uint8Array;
  try {
    const [salt, iv, data] = parts as [Uint8Array, Uint8Array, Uint8Array];
    const key = await cipherKey(password, salt, f.iterations);
    seed = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: label(owner, f.keyHash) }, key, data as BufferSource));
  } catch {
    throw new KeyFileProblem('badPassword');
  }
  const key = fromSeed(seed);
  seed.fill(0);
  if (keyHashOf(key) !== f.keyHash) throw new KeyFileProblem('badFile');
  return key;
}

/** Signs with fresh randomness and checks the result before it is used. */
export function sign(key: QuantumKey, digest: Hex): Hex {
  const message = hexToBytes(digest);
  const signature = ml_dsa65.sign(message, key.secretKey);
  if (!ml_dsa65.verify(signature, message, hexToBytes(key.publicKey))) throw new Error('Signing failed.');
  return bytesToHex(signature);
}

// The messages are built here and not read from the node, so that a dishonest node cannot have another receiver signed.
// test/digest.test.ts compares them with messages the contract itself asked the verifier about.
const typehash = (type: string) => keccak256(stringToHex(type));
const words = (type: string, types: ('uint256' | 'address' | 'bytes32')[] = [], values: unknown[] = []) =>
  keccak256(encodeAbiParameters([{ type: 'bytes32' }, ...types.map((t) => ({ type: t }))], [typehash(type), ...values] as never));

/** The 32 bytes a key signs for one action of an account. `nonce` makes every signature usable once. */
export function digestOf(o: KeyOwner, keyHash: Hex, nonce: bigint, action: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'address' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' }],
      [typehash('Rovelend Quantum v1'), BigInt(o.chainId), o.account, o.owner, keyHash, nonce, action],
    ),
  );
}

const loan = (name: string) => (asset: Address, amount: bigint, receiver: Address, deadline: bigint) =>
  words(`${name}(address asset,uint256 amount,address receiver,uint256 deadline)`, ['address', 'uint256', 'address', 'uint256'], [asset, amount, receiver, deadline]);

export const actions = {
  register: (recoveryDelay: bigint) => words('Register(uint256 recoveryDelay)', ['uint256'], [recoveryDelay]),
  withdraw: (shares: bigint, minAssets: bigint, receiver: Address, deadline: bigint) =>
    words('Withdraw(uint256 shares,uint256 minAssets,address receiver,uint256 deadline)', ['uint256', 'uint256', 'address', 'uint256'], [shares, minAssets, receiver, deadline]),
  borrow: loan('Borrow'),
  withdrawCollateral: loan('WithdrawCollateral'),
  rotate: (newKeyHash: Hex, deadline: bigint) => words('Rotate(bytes32 newKeyHash,uint256 deadline)', ['bytes32', 'uint256'], [newKeyHash, deadline]),
  accept: () => words('Accept()'),
  cancelRecovery: (pendingKeyHash: Hex) => words('CancelRecovery(bytes32 pendingKeyHash)', ['bytes32'], [pendingKeyHash]),
};
