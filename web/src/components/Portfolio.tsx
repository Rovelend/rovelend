// SPDX-License-Identifier: MIT
'use client';

import { useQuery } from '@tanstack/react-query';
import type { Address } from 'viem';
import { readActivity } from '@/lib/activity';
import { explorer } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { percent, usd } from '@/lib/math';
import { Icon } from './ui';

const shades = ['bg-[#f5f5f6]', 'bg-[#9c9ca6]', 'bg-[#4b4b54]'];

/** How the assets split between deposit, collateral and wallet. */
export function Allocation({ parts }: { parts: [label: string, value: bigint | undefined][] }) {
  const { t } = useLang();
  const total = parts.reduce<bigint | undefined>((sum, [, v]) => (sum === undefined || v === undefined ? undefined : sum + v), 0n);
  const share = (v: bigint | undefined) => (total && v !== undefined ? Number((v * 10_000n) / total) / 10_000 : undefined);
  return (
    <section className="card p-6" aria-labelledby="allocation">
      <div className="flex items-baseline justify-between gap-4"><h2 id="allocation" className="text-[18px] font-[550]">{t('allocation')}</h2><span className="num text-[16px] font-[550]">{usd(total)}</span></div>
      <div aria-hidden className="mt-5 flex h-2.5 gap-1 overflow-hidden rounded-full bg-[#ffffff0f]">
        {parts.map(([label, v], i) => { const s = share(v); return s ? <span key={label} className={`h-full rounded-full transition-[width] duration-500 ${shades[i]}`} style={{ width: `${Math.max(s * 100, 1.5)}%` }} /> : null; })}
      </div>
      <dl className="mt-5 grid gap-4 sm:grid-cols-3">
        {parts.map(([label, v], i) => (
          <div key={label}><dt className="flex items-center gap-2 text-[14px] text-muted"><span aria-hidden className={`h-2.5 w-2.5 rounded-full ${shades[i]}`} />{label}</dt>
            <dd className="num mt-1 text-[16px] font-[550]">{usd(v)} <span className="text-[14px] font-normal text-muted">{percent(share(v), 1)}</span></dd></div>
        ))}
      </dl>
    </section>
  );
}

export function History({ address }: { address: Address }) {
  const { t, lang } = useLang();
  const { data = [] } = useQuery({ queryKey: ['activity', address], queryFn: () => readActivity(address) });
  return (
    <section className="card overflow-hidden" aria-labelledby="history">
      <div className="flex items-start justify-between gap-4 px-6 pb-4 pt-6">
        <div><h2 id="history" className="text-[18px] font-[550]">{t('history')}</h2><p className="text-[14px] text-muted">{t('historyText')}</p></div>
        <a href={explorer('address', address)} target="_blank" rel="noopener noreferrer" className="shrink-0 text-[14px] text-muted underline underline-offset-4 hover:text-ink">{t('fullHistory')}</a>
      </div>
      {data.length === 0 && <p className="border-t border-line px-6 py-5 text-[14px] text-muted">{t('noHistory')}</p>}
      <ul>
        {data.slice(0, 8).map((a) => (
          <li key={a.hash} className="border-t border-line">
            <a href={explorer('tx', a.hash)} target="_blank" rel="noopener noreferrer" className="row-link flex items-center justify-between gap-4 px-6 py-4">
              <span><span className="block font-[550]">{t(a.label)}</span><span className="text-[14px] text-muted">{new Date(a.time).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span></span>
              <span className="num flex items-center gap-3">{a.text}<span className="text-muted"><Icon name="arrow" size={15} /></span></span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
