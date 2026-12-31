// SPDX-License-Identifier: MIT
'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, erc20Abi, parseAbi, type Address, type Hex } from 'viem';
import { useConnection, usePublicClient, useWalletClient } from 'wagmi';
import { type Activity, addActivity } from './activity';
import { WOKB, chain } from './config';

export const wokbAbi = parseAbi(['function deposit() payable', 'function withdraw(uint256 amount)']);

export interface Call {
  address: Address;
  abi: readonly unknown[];
  functionName: string;
  args: readonly unknown[];
  /** Token the call pulls from the wallet. Exactly this much is approved, never an unlimited amount. */
  spend?: { token: Address; amount: bigint };
  /** OKB to send along. */
  value?: bigint;
  /** What the history says about it. */
  note?: Pick<Activity, 'label' | 'text'>;
  /** OKB to turn into WOKB first. */
  wrap?: bigint;
}

export type TxState = { step: 'idle' | 'approve' | 'confirm' | 'pending' | 'done' } | { step: 'error'; message: string };

export function explain(error: unknown): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return 'Rejected in the wallet.';
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    // CapExceeded -> "Cap exceeded"
    const name = revert instanceof ContractFunctionRevertedError ? revert.data?.errorName : undefined;
    if (name) return name.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`) + '.';
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : 'Transaction failed.';
}

export function useTx() {
  const [state, setState] = useState<TxState>({ step: 'idle' });
  const [hash, setHash] = useState<Hex>();
  const { address } = useConnection();
  const client = usePublicClient({ chainId: chain.id })!;
  const { data: wallet } = useWalletClient({ chainId: chain.id });
  const queries = useQueryClient();

  async function send(call: Omit<Call, 'spend' | 'wrap' | 'note'>): Promise<Hex> {
    setState({ step: 'confirm' });
    // Simulated first, so that a call that would fail is explained instead of signed.
    const { request } = await client.simulateContract({ ...call, account: address } as never);
    // The estimate can miss the interest update that a later block adds, and would then run out of gas.
    const gas = await client.estimateContractGas({ ...call, account: address } as never);
    const sent = await wallet!.writeContract({ ...(request as object), gas: (gas * 3n) / 2n + 50_000n } as never);
    setHash(sent);
    setState({ step: 'pending' });
    const receipt = await client.waitForTransactionReceipt({ hash: sent });
    if (receipt.status !== 'success') throw new Error('The transaction was reverted.');
    return sent;
  }

  async function run(call: Call): Promise<boolean> {
    if (!wallet || !address) return false;
    setHash(undefined);
    try {
      const { spend, wrap, note, ...main } = call;
      if (wrap) await send({ address: WOKB, abi: wokbAbi, functionName: 'deposit', args: [], value: wrap });
      if (spend) {
        const { token, amount } = spend;
        const allowance = await client.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [address, call.address] });
        if (allowance < amount) await send({ address: token, abi: erc20Abi, functionName: 'approve', args: [call.address, amount] });
      }
      const mined = await send(main);
      if (note) addActivity(address, { ...note, hash: mined, time: Date.now() });
      // "Done" waits for the new balances, so that it never stands next to old ones.
      await queries.invalidateQueries();
      setState({ step: 'done' });
      return true;
    } catch (error) {
      setState({ step: 'error', message: explain(error) });
      return false;
    }
  }

  const reset = () => setState({ step: 'idle' });
  return { state, hash, run, reset, busy: ['approve', 'confirm', 'pending'].includes(state.step) };
}
