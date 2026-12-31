// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import { type Address, formatUnits, maxUint256 } from 'viem';
import { accountAbi } from '@/lib/abi';
import { GAS_RESERVE, LIVE, MARKETS, USDG, WOKB } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { amount, borrowRoom, healthOf, parseAmount, usd, valueOf, withdrawable } from '@/lib/math';
import { useMe, useProtocol } from '@/lib/protocol';
import { actions } from '@/lib/quantum';
import { useSigner } from '@/lib/signer';
import { useTx } from '@/lib/tx';
import { BothKeys, useReceiver } from './BothKeys';
import { Action, AmountInput, HealthBar, Note, Row, Tabs } from './ui';

type Mode = 'deposit' | 'borrow' | 'repay' | 'takeBack';
const min = (...v: bigint[]) => v.reduce((a, b) => (a < b ? a : b));

export function LoanPanel({ id }: { id: string }) {
  const { t } = useLang();
  const { markets, pool } = useProtocol();
  const { data: me } = useMe();
  const index = MARKETS.findIndex((m) => m.id === id);
  const m = markets[index]!;
  const [mode, setMode] = useState<Mode>('deposit');
  const [text, setText] = useState('');
  const to = useReceiver(me?.account);
  const signer = useSigner();
  const tx = useTx();

  const p = me?.positions[index] ?? { collateral: 0n, debt: 0n, wallet: 0n };
  // OKB counts as WOKB, because it is wrapped on the way.
  const spare = m.asset === WOKB && me && me.okb > GAS_RESERVE ? me.okb - GAS_RESERVE : 0n;
  const owned = p.wallet + spare;
  const price = m.price ?? 0n;
  const usdg = me?.usdg ?? 0n;
  const inCollateral = mode === 'deposit' || mode === 'takeBack';
  const decimals = inCollateral ? m.decimals : USDG.decimals;
  const symbol = inCollateral ? m.symbol : 'USDG';
  const ceiling = m.debt !== undefined && m.debtCeiling > m.debt ? m.debtCeiling - m.debt : 0n;
  const limits: Record<Mode, bigint> = {
    deposit: owned,
    borrow: m.borrowPrice ? min(borrowRoom(valueOf(p.collateral, m.decimals, m.borrowPrice), m.ltvBps, p.debt), pool?.cash ?? 0n, ceiling) : 0n,
    repay: min(p.debt, usdg),
    takeBack: withdrawable(p.collateral, m.decimals, m.borrowPrice ?? 0n, m.ltvBps, p.debt),
  };
  const limit = limits[mode];
  const value = parseAmount(text, decimals);
  const over = value !== undefined && value > limit;
  const change = value ?? 0n;
  const collateral = mode === 'deposit' ? p.collateral + change : mode === 'takeBack' ? p.collateral - min(change, p.collateral) : p.collateral;
  const debt = mode === 'borrow' ? p.debt + change : mode === 'repay' ? p.debt - min(change, p.debt) : p.debt;
  const worth = (c: bigint) => valueOf(c, m.decimals, price);
  const healthAfter = healthOf(worth(collateral), m.thresholdBps, debt);
  const needsKey = mode === 'borrow' || mode === 'takeBack';
  const changed = Boolean(value && me);

  async function submit() {
    if (!value || over || !me?.keys) return;
    const account = { address: me.account, abi: accountAbi };
    const note = { label: ({ deposit: 'addCol', borrow: 'borrow', repay: 'repay', takeBack: 'removeCol' } as const)[mode], text: `${amount(value, decimals, 4)} ${symbol}` };
    let done: boolean;
    if (mode === 'deposit') done = await tx.run({ ...account, functionName: 'depositCollateral', args: [m.asset, value], spend: { token: m.asset, amount: value }, wrap: value > p.wallet ? value - p.wallet : undefined, note });
    else if (mode === 'repay') {
      // A full repayment names no amount, because interest grows until it is mined. The approval gets a small margin.
      const margin = min(value + value / 1_000n + 1n, usdg);
      const full = value === p.debt && margin > value;
      done = await tx.run({ ...account, functionName: 'repay', args: [m.asset, full ? maxUint256 : value], spend: { token: USDG.address, amount: full ? margin : value }, note });
    } else {
      if (!to.valid) return;
      const functionName = mode === 'borrow' ? 'borrow' : 'withdrawCollateral';
      done = await signer.withKey(({ publicKey, sign, deadline }) => {
        const args = [m.asset, value, to.value as Address, deadline] as const;
        return tx.run({ ...account, functionName, args: [...args, publicKey, sign(actions[functionName](...args))], note });
      });
    }
    if (done) setText('');
  }

  const balance = { deposit: `${t('wallet')} ${me ? amount(owned, m.decimals, 4) : '—'}`, borrow: `${t('canBorrow')} ${me ? amount(limit, 6) : '—'}`, repay: `${t('wallet')} ${me ? amount(usdg, 6) : '—'}`, takeBack: `${t('available')} ${me ? amount(limit, m.decimals, 4) : '—'}` }[mode];
  return (
    <form className="card space-y-5 p-5 md:p-6" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Tabs active={mode} onChange={(next) => { setMode(next); setText(''); signer.reset(); tx.reset(); }} items={(['deposit', 'borrow', 'repay', 'takeBack'] as const).map((x) => ({ id: x, label: t(x) }))} />
      <AmountInput value={text} symbol={symbol} note={balance} usd={inCollateral && value && price ? usd(worth(value)) : undefined} onChange={setText} onMax={() => setText(formatUnits(limit, decimals))} />
      {mode === 'deposit' && m.asset === WOKB && <p className="px-1 text-[13px] text-muted">{t('wrapNote')}</p>}
      <dl className="space-y-3 px-1">
        <Row label={t('colValue')} value={me ? usd(worth(p.collateral)) : '—'} next={changed && inCollateral ? usd(worth(collateral)) : undefined} />
        <Row label={t('debt')} value={me ? usd(p.debt) : '—'} next={changed && !inCollateral ? usd(debt) : undefined} />
      </dl>
      {(debt > 0n || p.debt > 0n) && <div className="px-1"><HealthBar before={p.health} health={healthAfter} /></div>}
      {LIVE && pool && needsKey && m.borrowPrice === undefined && <Note>{t('closedNote')}</Note>}
      {needsKey && me?.keys && value && !over ? <BothKeys signer={signer} to={to} /> : null}
      <Action tx={tx} signed={needsKey && signer.ready ? me?.account : undefined} needsAccount={me && !me.keys} disabled={signer.busy || tx.busy || !value || over || (needsKey && (!signer.ready || !to.valid))}
        label={signer.busy && !tx.busy ? t('working') : over ? t('tooMuch') : value ? t(mode) : t('enter')} />
    </form>
  );
}
