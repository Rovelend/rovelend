// SPDX-License-Identifier: MIT
'use client';

import Link from 'next/link';
import { explorer } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { amount, apy, bps, percent, usd } from '@/lib/math';
import { useProtocol } from '@/lib/protocol';
import { LoanPanel } from './LoanPanel';
import { RateCurve } from './RateCurve';
import { Row, Stat, TokenIcon } from './ui';

export function MarketView({ id }: { id: string }) {
  const { t } = useLang();
  const { markets, pool } = useProtocol();
  const m = markets.find((x) => x.id === id)!;
  return (
    <div className="wrap grid gap-6 pt-8 lg:gap-8 [&>*]:min-w-0 lg:grid-cols-[1fr_400px]">
      <div className="max-lg:contents lg:space-y-6 [&>*]:min-w-0">
        <Link href="/markets" className="inline-block py-1 text-[14px] text-muted hover:text-ink">← {t('markets')}</Link>
        <div className="flex items-center gap-4"><span className="flex"><TokenIcon symbol={m.symbol} size={56} /><span className="-ml-4 self-end rounded-full bg-page p-[3px]"><TokenIcon symbol="USDG" size={28} /></span></span><div><h1 className="text-[34px] font-[550] leading-tight tracking-[-0.03em]">{m.symbol}</h1><p className="text-muted">{m.name}</p></div></div>
        <section className="card grid grid-cols-2 gap-x-6 gap-y-7 p-6 md:grid-cols-4 md:p-7">
          <Stat label={t('price')} value={usd(m.price && m.price / 10n ** 12n)} /><Stat label={t('maxLtv')} value={bps(m.ltvBps)} /><Stat label={t('liquidation')} value={bps(m.thresholdBps)} /><Stat label={t('borrowApy')} value={percent(pool && apy(pool.borrowRate))} />
        </section>
        <section className="card p-6 max-lg:order-3 md:p-7"><dl className="grid gap-x-12 gap-y-4 md:grid-cols-2">
          <Row label={t('borrowed')} value={usd(m.debt)} /><Row label={t('room')} value={usd(pool && m.debtCeiling)} />
          <Row label={t('bonus')} value={bps(m.bonusBps)} /><Row label={t('colCap')} value={pool ? `${amount(m.collateralCap, m.decimals, 0)} ${m.symbol}` : '—'} />
          <Row label={t('oracle')} value={t('oracleValue')} /><Row label={t('contract')} value={<a className="underline underline-offset-4 hover:text-muted" href={explorer('address', m.asset)} target="_blank" rel="noopener noreferrer">{m.asset.slice(0, 6)}…{m.asset.slice(-4)}</a>} />
        </dl></section>
        <div className="max-lg:order-3"><RateCurve /></div>
      </div>
      <div className="max-lg:order-2 lg:sticky lg:top-24 lg:self-start"><LoanPanel key={id} id={id} /></div>
    </div>
  );
}
