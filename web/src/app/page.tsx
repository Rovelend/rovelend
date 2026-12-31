// SPDX-License-Identifier: MIT
'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Markets } from '@/components/Markets';
import { Icon } from '@/components/ui';
import { MARKETS } from '@/lib/config';
import { useLang } from '@/lib/i18n';

export default function Home() {
  const { t } = useLang();
  const facts = [
    ['key', t('s1'), t('s1t')], ['layers', `${MARKETS.length} ${t('assets')}`, t('s2t')],
    ['percent', `${Math.max(...MARKETS.map((m) => m.ltvBps)) / 100}%`, t('s3t')], ['clock', t('s4'), t('s4t')],
  ] as const;
  const h2 = 'text-[32px] font-[500] leading-[1.1] tracking-[-0.03em] md:text-[44px]';
  return (
    <>
      <section className="relative -mt-[76px] overflow-hidden pt-[76px]">
        <Image src="/scene.webp" alt="" fill priority sizes="100vw" className="hero-scene object-cover object-[74%_50%]" />
        <div className="wrap relative grid items-center gap-x-10 pb-32 pt-14 lg:grid-cols-[1.1fr_1fr] lg:pb-40 lg:pt-20">
          <div>
            <p className="inline-flex items-center gap-2.5 rounded-full bg-[#ffffff12] py-2 pl-3 pr-4 text-[14px] text-[#dcdce0]"><Icon name="shield" size={17} />{t('eyebrow')}</p>
            <h1 className="mt-6 text-[44px] font-[500] leading-[1.03] tracking-[-0.035em] md:text-[68px]">{t('hero')}</h1>
            <p className="mt-6 max-w-[33em] text-[18px] leading-[1.55] text-[#c9c9cf]">{t('heroText')}</p>
            <div className="mt-9 flex flex-wrap gap-3"><Link href="/account" className="btn btn-main">{t('launch')}<Icon name="arrow" size={18} /></Link><Link href="/docs" className="btn btn-soft">{t('readDocs')}</Link></div>
            <p className="mt-6 text-[14px] text-muted">{t('unaudited')}</p>
          </div>
          <Image src="/ribbon.webp" alt="" width={1240} height={809} priority className="float mx-auto mt-16 w-[86%] max-w-[560px] lg:mt-0" />
        </div>
      </section>

      <section className="wrap relative -mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(([icon, a, b]) => (
          <div key={b} className="flex items-center gap-4"><span className="grid h-13 w-13 shrink-0 place-items-center rounded-2xl bg-[#ffffff0d] shadow-[inset_0_0_0_1px_var(--line)]"><Icon name={icon} size={23} /></span>
            <div><p className="text-[21px] font-[550] leading-tight tracking-[-0.02em]">{a}</p><p className="text-[14px] text-muted">{b}</p></div></div>
        ))}
      </section>

      <section className="wrap mt-20 grid gap-5 md:grid-cols-3">
        {([['shield', 'c1', 'c1t'], ['layers', 'c2', 'c2t'], ['wallet', 'c3', 'c3t']] as const).map(([icon, a, b]) => (
          <div key={a} className="card relative overflow-hidden p-8">
            <div aria-hidden className="absolute -bottom-32 -right-24 h-64 w-72 rounded-full bg-[#ffffff14] blur-3xl" />
            <span className="relative grid h-12 w-12 place-items-center rounded-2xl bg-[#ffffff12]"><Icon name={icon} size={23} /></span>
            <h2 className="relative mt-10 text-[21px] font-[550] tracking-[-0.02em]">{t(a)}</h2><p className="relative mt-2.5 text-[15px] leading-6 text-[#b9b9c1]">{t(b)}</p>
          </div>
        ))}
      </section>

      <section className="wrap mt-28">
        <div className="mb-9 flex flex-wrap items-end justify-between gap-5"><div className="max-w-xl"><h2 className={h2}>{t('marketsTitle')}</h2><p className="mt-3 text-[16px] text-muted">{t('marketsText')}</p></div><Link href="/markets" className="btn btn-soft">{t('viewAll')}</Link></div>
        <Markets />
      </section>

      <section className="wrap mt-28">
        <div className="grid gap-10 rounded-[32px] bg-[linear-gradient(180deg,#ececee,#d5d5d9)] p-8 text-[#0b0b0d] md:p-14 lg:grid-cols-[1fr_1.4fr]">
          <h2 className={h2}>{t('limitsTitle')}</h2>
          <ul className="text-[17px]">
            {([['l1', 'l1t'], ['l2', 'l2t'], ['l3', 'l3t'], ['l4', 'l4t'], ['l5', 'l5t']] as const).map(([a, b]) => <li key={a} className="border-t border-[#0b0b0d1f] py-4 first:border-0 first:pt-1"><strong className="font-[650]">{t(a)}</strong> {t(b)}</li>)}
          </ul>
        </div>
      </section>
    </>
  );
}
