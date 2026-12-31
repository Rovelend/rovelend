// SPDX-License-Identifier: MIT
'use client';

import { Markets, PoolStats } from '@/components/Markets';
import { useLang } from '@/lib/i18n';

export default function MarketsPage() {
  const { t } = useLang();
  return (
    <div className="wrap space-y-8 pt-10">
      <div><h1 className="text-[34px] font-[550] leading-tight tracking-[-0.03em]">{t('markets')}</h1><p className="mt-1 text-muted">{t('marketsText')}</p></div>
      <PoolStats />
      <Markets />
    </div>
  );
}
