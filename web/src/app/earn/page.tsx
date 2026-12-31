// SPDX-License-Identifier: MIT
'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { EarnPanel } from '@/components/EarnPanel';
import { PoolStats } from '@/components/Markets';
import { RateCurve } from '@/components/RateCurve';
import { TokenIcon } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { usd } from '@/lib/math';
import { useProtocol } from '@/lib/protocol';

function Panel() {
  const start = useSearchParams().get('tab') === 'withdraw' ? 'withdraw' : 'supply';
  return <EarnPanel key={start} start={start} />;
}

export default function Earn() {
  const { t } = useLang();
  const { pool } = useProtocol();
  const used = pool && pool.supplyCap > 0n ? Number((pool.totalAssets * 1_000n) / pool.supplyCap) / 10 : 0;
  return (
    <div className="wrap grid gap-8 pt-10 [&>*]:min-w-0 lg:grid-cols-[1fr_400px]">
      <div className="space-y-6">
        <div className="flex items-center gap-4"><TokenIcon symbol="USDG" size={56} /><div><h1 className="text-[34px] font-[550] leading-tight tracking-[-0.03em]">{t('earnTitle')}</h1><p className="text-muted">{t('earnText')}</p></div></div>
        <section className="card space-y-7 p-6 md:p-7"><PoolStats />
          <div><div className="num flex justify-between gap-4 text-[14px]"><span className="text-muted">{t('capRow')}</span><span>{usd(pool?.totalAssets)} / {usd(pool?.supplyCap)}</span></div>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#ffffff14]"><div className="h-full rounded-full bg-ink" style={{ width: `${Math.min(100, used)}%` }} /></div></div>
        </section>
        <RateCurve />
        <p className="px-1 text-[14px] text-muted">{t('rateNote')}</p>
      </div>
      <div className="max-lg:row-start-1 max-lg:mt-2 lg:sticky lg:top-24 lg:self-start"><Suspense fallback={<EarnPanel />}><Panel /></Suspense></div>
    </div>
  );
}
