// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import type { Hex } from 'viem';
import { useConnection, usePublicClient } from 'wagmi';
import { emptyKeyInput, keyProblem } from '@/components/KeyFile';
import { accountAbi } from './abi';
import { chain } from './config';
import type { Key } from './i18n';
import { useMe } from './protocol';
import { type KeyOwner, type QuantumKey, digestOf, keyHashOf, openKeyFile, sign } from './quantum';

export interface Signer {
  publicKey: Hex;
  /** Signs one action of the account, valid once. */
  sign: (action: Hex) => Hex;
  /** A time half an hour from the chain's now. */
  deadline: bigint;
}

/** Opens the key file for one signature. The key is not kept. */
export function useSigner() {
  const { address } = useConnection();
  const { data: me } = useMe();
  const client = usePublicClient({ chainId: chain.id })!;
  const [file, setFile] = useState(emptyKeyInput);
  const [problem, setProblem] = useState<Key>();
  const [busy, setBusy] = useState(false);
  const owner: KeyOwner | undefined = me && address ? { chainId: chain.id, account: me.account, owner: address } : undefined;

  async function withKey(job: (signer: Signer) => Promise<boolean>): Promise<boolean> {
    if (!owner) return false;
    setProblem(undefined);
    setBusy(true);
    let key: QuantumKey | undefined;
    try {
      key = await openKeyFile(owner, file.text, file.password);
      const account = { address: owner.account, abi: accountAbi } as const;
      const [current, nonce, block] = await Promise.all([
        client.readContract({ ...account, functionName: 'keyHash' }),
        client.readContract({ ...account, functionName: 'nonce' }),
        client.getBlock(),
      ]);
      const open = key;
      if (keyHashOf(open) !== current) {
        setProblem('wrongKey');
        return false;
      }
      const done = await job({ publicKey: open.publicKey, sign: (action) => sign(open, digestOf(owner, current, nonce, action)), deadline: block.timestamp + 1_800n });
      if (done) setFile(emptyKeyInput);
      return done;
    } catch (e) {
      setProblem(keyProblem(e) ?? 'rpcError');
      return false;
    } finally {
      key?.secretKey.fill(0);
      setBusy(false);
    }
  }
  const reset = () => { setFile(emptyKeyInput); setProblem(undefined); };
  return { owner, file, setFile, problem, busy, ready: Boolean(file.text && file.password), withKey, reset };
}
