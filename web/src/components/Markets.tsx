// SPDX-License-Identifier: MIT
'use client';

import Link from 'next/link';
import { useLang } from '@/lib/i18n';
import { apy, bps, percent, usd } from '@/lib/math';
import { useProtocol } from '@/lib/protocol';
import { TokenIcon } from './ui';

const cols = 'grid grid-cols-[1.5fr_1fr] md:grid-cols-[1.700fr_1fr_1fr_1fr_1fr_1fr] items-center gap-4 px-5 md:px-7';

export function Markets() {
  const { t } = useLang();
  const { markets, pool } = useProtocol();
  return (
    <div className="card overflow-hidden">
      <div className={`${cols} hidden py-4 text-[13px] text-muted md:grid`}>
        <span>{t('collateral')}</span>{(['price', 'maxLtv', 'liquidation', 'borrowed', 'borrowApy'] as const).map((k) => <span key={k} className="text-right">{t(k)}</span>)}
      </div>
      {markets.map((m) => (
        <Link key={m.id} href={`/markets/${m.id}`} className={`row-link ${cols} num border-t border-line py-5 text-right first:border-0 max-md:[&:nth-child(2)]:border-0`}>
          <span className="flex min-w-0 items-center gap-3.5 text-left"><TokenIcon symbol={m.symbol} size={40} /><span className="min-w-0"><span className="block text-[16px] font-[550]">{m.symbol}</span><span className="block truncate text-[14px] text-muted">{m.name}</span></span></span>
          <span className="hidden md:block">{usd(m.price && m.price / 10n ** 12n)}</span>
          <span><span className="text-[16px] font-[550] md:text-[15px] md:font-normal">{bps(m.ltvBps)}</span><span className="block text-[13px] text-muted md:hidden">{t('maxLtv')}</span></span>
          <span className="hidden md:block">{bps(m.thresholdBps)}</span>
          <span className="hidden md:block">{usd(m.debt)}</span>
          <span className="hidden md:block">{percent(pool && apy(pool.borrowRate))}</span>
        </Link>
      ))}
    </div>
  );
}

/** Totals of the pool, shared by every market. */
export function PoolStats() {
  const { t } = useLang();
  const { pool } = useProtocol();
  const items = [[t('totalSupplied'), usd(pool?.totalAssets)], [t('totalBorrowed'), usd(pool?.totalDebt)], [t('available'), usd(pool?.cash)], [t('supplyApy'), percent(pool && apy(pool.supplyRate))]] as const;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-7 lg:grid-cols-4">
      {items.map(([label, value]) => <div key={label}><dt className="text-[14px] text-muted">{label}</dt><dd className="num mt-1 text-[28px] font-[550] tracking-[-0.02em]">{value}</dd></div>)}
    </dl>
  );
}
