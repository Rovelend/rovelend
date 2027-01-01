// SPDX-License-Identifier: MIT
// Uses the two-key administrator (QuantumAdmin). Run from the repository root:
//   node scripts/admin.mjs status
//   node scripts/admin.mjs link --recovery-days 30     makes the second key, once
//   node scripts/admin.mjs operator 0x...              names the wallet of the liquidation bot (0x0...0 switches it off)
// The key file is encrypted with a password typed here. The wallet password is asked by cast, and only cast sees it.
// Every transaction is simulated on X Layer first and sent only after you type "yes".
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { actions, createKeyFile, digestOf, keyHashOf, MIN_PASSWORD, openKeyFile, sign } from '../web/src/lib/quantum.ts';

const viem = await import(pathToFileURL(createRequire(new URL('../web/package.json', import.meta.url)).resolve('viem')).href);
const { createPublicClient, encodeAbiParameters, encodeFunctionData, formatEther, getAddress, http, isAddress, keccak256, parseAbi, stringToHex, zeroAddress, zeroHash } = viem;

const d = JSON.parse(readFileSync(new URL('../keeper/deployments/xlayer.json', import.meta.url), 'utf8'));
const rpc = process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
const client = createPublicClient({ transport: http(rpc, { retryCount: 4 }) });
const admin = {
  address: getAddress(d.quantumAdmin),
  abi: parseAbi([
    'function owner() view returns (address)', 'function keyHash() view returns (bytes32)', 'function nonce() view returns (uint256)',
    'function recoveryDelay() view returns (uint256)', 'function recoveryReadyAt() view returns (uint256)',
    'function digestOf(bytes32 signingKeyHash, bytes32 action) view returns (bytes32)',
    'function register(uint256 delay, bytes publicKey, bytes signature)',
    'function execute(address target, bytes data, uint256 deadline, bytes publicKey, bytes signature) returns (bytes)',
    'error NotOwner()', 'error AlreadyRegistered()', 'error NotRegistered()', 'error InvalidRecoveryDelay()', 'error Expired()', 'error WrongKey()', 'error InvalidSignature()', 'error NotTreasury()',
  ]),
};
const executor = { address: getAddress(d.executor), abi: parseAbi(['function operator() view returns (address)', 'function setOperator(address newOperator)']) };
const get = (functionName, args = []) => client.readContract({ ...admin, functionName, args });
const KEY_FILE = resolve(process.env.ROVE_ADMIN_KEY_FILE ?? join(homedir(), 'rovelend-admin-quantum-key.json'));
const WALLET = process.env.ROVE_ADMIN_KEYSTORE ?? join(homedir(), '.foundry/keystores/rovelend-admin');

const stop = (message) => { console.error(message); process.exit(1); };

/** One line from the terminal. A hidden line is not shown while it is typed. */
function ask(question, hidden = false) {
  const line = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  return new Promise((done) => {
    line.question(question, (answer) => { line.close(); if (hidden) process.stdout.write('\n'); done(answer); });
    if (hidden) line._writeToOutput = () => {};
    line.on('SIGINT', () => stop('\nStopped. Nothing was sent.'));
  });
}

async function send(functionName, args, summary) {
  await client.simulateContract({ ...admin, functionName, args, account: await get('owner') });
  console.log(`\nThe simulation on X Layer passed.\n${summary}\nContract: ${admin.address}\nSent from: ${await get('owner')}\nOKB sent along: 0 (only the network fee)`);
  if ((await ask('\nType yes to send it: ')).trim() !== 'yes') stop('Nothing was sent.');
  const from = process.env.ROVE_TEST_UNLOCKED === '1' && /^http:\/\/127\.0\.0\.1:/.test(rpc) ? ['--unlocked', '--from', await get('owner')] : ['--keystore', WALLET];
  if (from[0] === '--keystore') console.log('cast now asks for the password of the rovelend-admin wallet.');
  const sent = spawnSync('cast', ['send', admin.address, encodeFunctionData({ ...admin, functionName, args }), '--rpc-url', rpc, ...from], { stdio: 'inherit' });
  if (sent.status !== 0) stop('cast reported a problem. Run "status" before trying again.');
}

async function status() {
  const [owner, keyHash, delay, recovery, operator] = [await get('owner'), await get('keyHash'), await get('recoveryDelay'), await get('recoveryReadyAt'), await client.readContract({ ...executor, functionName: 'operator' })];
  console.log(`Administrator contract: ${admin.address}`);
  console.log(`Wallet: ${owner} (${formatEther(await client.getBalance({ address: owner }))} OKB)`);
  console.log(`Second key: ${keyHash === zeroHash ? 'not linked yet' : `linked, recovery ${delay ? `after ${delay / 86_400n} days` : 'off'}`}`);
  if (recovery) console.log(`WARNING: a key replacement is pending and can finish after ${new Date(Number(recovery) * 1000).toISOString()}`);
  console.log(`Bot operator: ${operator === zeroAddress ? 'none, the executor is off' : `${operator} (${formatEther(await client.getBalance({ address: operator }))} OKB)`}`);
}

async function link(days) {
  if (!(days === 0 || (Number.isInteger(days) && days >= 14 && days <= 365))) stop('Use --recovery-days 0 (off) or 14 to 365.');
  if ((await get('keyHash')) !== zeroHash) stop('A second key is linked already.');
  const identity = { chainId: await client.getChainId(), account: admin.address, owner: await get('owner') };
  if (!existsSync(KEY_FILE)) {
    console.log(`A new key file will be written to ${KEY_FILE}`);
    const password = await ask(`Choose a password for it (at least ${MIN_PASSWORD} characters, not shown): `, true);
    if (password.length < MIN_PASSWORD) stop('Too short. Nothing was written.');
    if ((await ask('The same password again: ', true)) !== password) stop('The passwords differ. Nothing was written.');
    writeFileSync(KEY_FILE, (await createKeyFile(identity, password)).text, { mode: 0o600, flag: 'wx' });
    console.log('Key file written. Copy it to a second place now. Without the file and its password nobody can administer the protocol.');
  }
  const key = await open(identity);
  const delay = BigInt(days) * 86_400n;
  const digest = await checked(identity, key, 0n, actions.register(delay));
  await send('register', [delay, key.publicKey, sign(key, digest)], `Action: link the second key, recovery ${days ? `after ${days} days` : 'off'}`);
  await status();
}

async function open(identity) {
  if (!existsSync(KEY_FILE)) stop(`No key file at ${KEY_FILE}`);
  try {
    return await openKeyFile(identity, readFileSync(KEY_FILE, 'utf8'), await ask('Password of the key file (not shown): ', true));
  } catch (error) {
    return stop(`The key file could not be opened: ${error.message}`);
  }
}

/** Builds the message here and compares it with the contract's own, so neither can be wrong alone. */
async function checked(identity, key, nonce, action) {
  const digest = digestOf(identity, keyHashOf(key), nonce, action);
  if (digest !== (await get('digestOf', [keyHashOf(key), action]))) stop('The message does not match the contract. Nothing was sent.');
  return digest;
}

async function operator(address) {
  if (!isAddress(address ?? '')) stop('Give the address of the bot wallet.');
  const next = getAddress(address);
  const owner = await get('owner');
  if (next === owner) stop('The bot needs its own wallet, not the administrator.');
  if ((await get('keyHash')) === zeroHash) stop('Link the second key first.');
  const identity = { chainId: await client.getChainId(), account: admin.address, owner };
  const key = await open(identity);
  const data = encodeFunctionData({ abi: executor.abi, functionName: 'setOperator', args: [next] });
  const deadline = (await client.getBlock()).timestamp + 1_800n;
  const type = keccak256(stringToHex('Execute(address target,bytes32 dataHash,uint256 deadline)'));
  const action = keccak256(encodeAbiParameters(['bytes32', 'address', 'bytes32', 'uint256'].map((t) => ({ type: t })), [type, executor.address, keccak256(data), deadline]));
  const digest = await checked(identity, key, await get('nonce'), action);
  await send('execute', [executor.address, data, deadline, key.publicKey, sign(key, digest)], `Action: ${next === zeroAddress ? 'switch the bot off' : `allow ${next} to run liquidations`}`);
  await status();
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'status') await status();
else if (command === 'link' && rest[0] === '--recovery-days' && rest[1]) await link(Number(rest[1]));
else if (command === 'operator') await operator(rest[0]);
else stop('Commands: status | link --recovery-days <0 or 14-365> | operator <address>');
