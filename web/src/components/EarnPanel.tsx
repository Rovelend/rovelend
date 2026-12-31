// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import { type Address, formatUnits } from 'viem';
import { useConnection, usePublicClient } from 'wagmi';
import { accountAbi, poolAbi } from '@/lib/abi';
import { POOL, USDG, chain } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { amount, apy, parseAmount, percent, usd } from '@/lib/math';
import { useMe, useProtocol } from '@/lib/protocol';
import { actions } from '@/lib/quantum';
import { useSigner } from '@/lib/signer';
import { useTx } from '@/lib/tx';
import { BothKeys, useReceiver } from './BothKeys';
import { Action, AmountInput, Row, Tabs } from './ui';

const min = (...v: bigint[]) => v.reduce((a, b) => (a < b ? a : b));

export function EarnPanel({ start = 'supply' }: { start?: 'supply' | 'withdraw' }) {
  const { t } = useLang();
  const { address } = useConnection();
  const { pool } = useProtocol();
  const { data: me } = useMe();
  const client = usePublicClient({ chainId: chain.id })!;
  const [tab, setTab] = useState<'supply' | 'withdraw'>(start);
  const [text, setText] = useState('');
  const to = useReceiver(me?.account);
  const signer = useSigner();
  const tx = useTx();

  const supplied = me?.supplied ?? 0n;
  const room = pool && pool.supplyCap > pool.totalAssets ? pool.supplyCap - pool.totalAssets : 0n;
  const limit = tab === 'supply' ? min(me?.usdg ?? 0n, room) : min(supplied, pool?.cash ?? 0n);
  const value = parseAmount(text, USDG.decimals);
  const over = value !== undefined && value > limit;
  const next = tab === 'supply' ? supplied + (value ?? 0n) : supplied - min(value ?? 0n, supplied);
  const rate = pool && apy(pool.supplyRate);

  async function submit() {
    if (!value || over || !me?.keys || !address) return;
    const account = { address: me.account, abi: accountAbi };
    const note = { label: tab, text: `${amount(value, 6)} USDG` } as const;
    if (tab === 'supply') {
      if (await tx.run({ ...account, functionName: 'supply', args: [value], spend: { token: USDG.address, amount: value }, note })) setText('');
      return;
    }
    if (!to.valid) return;
    const done = await signer.withKey(async ({ publicKey, sign, deadline }) => {
      // Taking everything out goes by shares, so that no fraction stays behind.
      const wanted = value === supplied ? me.shares : await client.readContract({ address: POOL!, abi: poolAbi, functionName: 'convertToShares', args: [value] });
      const args = [min(wanted, me.shares), (value * 9_990n) / 10_000n, to.value as Address, deadline] as const;
      return tx.run({ ...account, functionName: 'withdraw', args: [...args, publicKey, sign(actions.withdraw(...args))], note });
    });
    if (done) setText('');
  }

  const busy = signer.busy || tx.busy;
  const out = tab === 'withdraw';
  return (
    <form className="card space-y-5 p-5 md:p-6" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Tabs active={tab} onChange={(id) => { setTab(id); setText(''); signer.reset(); tx.reset(); }} items={[{ id: 'supply', label: t('supply') }, { id: 'withdraw', label: t('withdraw') }]} />
      <AmountInput value={text} symbol="USDG" onChange={setText} onMax={() => setText(formatUnits(limit, USDG.decimals))}
        note={`${t(out ? 'inAccount' : 'wallet')} ${me ? amount(out ? supplied : me.usdg, 6) : '—'}`} />
      <dl className="space-y-3 px-1">
        <Row label={t('yourSupply')} value={me ? usd(supplied) : '—'} next={value && me ? usd(next) : undefined} />
        <Row label={t('supplyApy')} value={percent(rate)} />
        {out ? <Row label={t('free')} value={usd(pool?.cash)} /> : <Row label={t('yearly')} value={rate === undefined ? '—' : usd(BigInt(Math.floor(Number(next) * rate)))} />}
      </dl>
      {out && me?.keys && value && !over ? <BothKeys signer={signer} to={to} /> : null}
      <Action tx={tx} signed={out && signer.ready ? me?.account : undefined} needsAccount={me && !me.keys} disabled={busy || !value || over || (out && (!signer.ready || !to.valid))}
        label={signer.busy && !tx.busy ? t('working') : over ? t('tooMuch') : value ? t(tab) : t('enter')} />
    </form>
  );
}
