// SPDX-License-Identifier: MIT
'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useConnection } from 'wagmi';
import { Allocation, History } from '@/components/Portfolio';
import { KeyCard } from '@/components/KeyCard';
import { Setup } from '@/components/Setup';
import { HealthBar, Icon, Row, TokenIcon } from '@/components/ui';
import { WalletAssets } from '@/components/WalletAssets';
import { WalletButton } from '@/components/Wallet';
import { LIVE, WOKB, chain, explorer } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { amount, apy, borrowRoom, percent, usd, valueOf } from '@/lib/math';
import { useMe, useProtocol } from '@/lib/protocol';

export default function Account() {
  const { t } = useLang();
  const { address, chainId } = useConnection();
  const { markets, pool } = useProtocol();
  const { data: me } = useMe();

  if (!LIVE || !address || chainId !== chain.id) {
    return (
      <div className="wrap pt-10"><section className="card relative grid min-h-[460px] place-items-center overflow-hidden p-8 text-center">
        <Image src="/scene.webp" alt="" fill sizes="1200px" className="object-cover opacity-50" />
        <div className="relative"><Image src="/ribbon.webp" alt="" width={1240} height={809} className="float mx-auto w-[230px]" /><h1 className="mt-8 text-[34px] font-[550] leading-tight tracking-[-0.03em]">{t('connectTitle')}</h1><p className="mb-7 mt-3 text-[#c9c9cf]">{t(LIVE ? 'connectText' : 'notLive')}</p>
          {LIVE && <div className="flex justify-center"><WalletButton /></div>}</div>
      </section></div>
    );
  }
  if (!me) return <div className="wrap pt-10"><div className="card h-[460px] animate-pulse" role="status" aria-label="…" /></div>;
  const owner = { chainId: chain.id, account: me.account, owner: address };
  if (!me.keys) return <div className="wrap pt-12"><Setup key={address} owner={owner} /></div>;

  const loans = markets.map((m, i) => ({ m, p: me.positions[i]!, worth: m.price === undefined ? undefined : valueOf(me.positions[i]!.collateral, m.decimals, m.price) })).filter(({ p }) => p.collateral > 0n || p.debt > 0n);
  // Without a price the totals are unknown, not zero.
  const collateral = loans.reduce<bigint | undefined>((sum, { worth }) => (sum === undefined || worth === undefined ? undefined : sum + worth), 0n);
  const debt = loans.reduce((sum, { p }) => sum + p.debt, 0n);
  const net = collateral === undefined ? undefined : me.supplied + collateral - debt;
  const room = loans.reduce((sum, { m, p }) => sum + (m.borrowPrice ? borrowRoom(valueOf(p.collateral, m.decimals, m.borrowPrice), m.ltvBps, p.debt) : 0n), 0n);
  const rate = pool && apy(pool.supplyRate);
  const okbPrice = markets.find((m) => m.asset === WOKB)?.price;
  const inWallet = okbPrice === undefined ? undefined : markets.reduce((sum, m, i) => sum + valueOf(me.positions[i]!.wallet, m.decimals, m.price ?? 0n), me.usdg + valueOf(me.okb, 18, okbPrice));
  const totals = [[t('borrowed'), debt], [t('canStill'), collateral === undefined ? undefined : room]] as const;
  return (
    <div className="wrap grid gap-6 pt-10 [&>*]:min-w-0 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <section className="card relative overflow-hidden p-7 md:p-9">
          <Image src="/scene.webp" alt="" fill sizes="800px" className="object-cover object-[60%_72%] opacity-45" />
          <div className="relative"><h1 className="text-[15px] text-[#c9c9cf]">{t('net')}</h1><p className="num mt-2 text-[52px] font-[500] leading-none tracking-[-0.04em] md:text-[68px]">{net !== undefined && net < 0n ? `-${usd(-net)}` : usd(net)}</p><p className="mt-3 text-[14px] text-[#c9c9cf]">{t('netText')}</p>
            <dl className="mt-7 flex flex-wrap gap-x-10 gap-y-4">{totals.map(([label, value]) => <div key={label}><dt className="text-[14px] text-[#c9c9cf]">{label}</dt><dd className="num mt-0.5 text-[20px] font-[550]">{usd(value)}</dd></div>)}</dl>
            <div className="mt-7 flex flex-wrap gap-3"><Link href="/earn" className="btn btn-main">{t('supply')} USDG</Link><Link href="/markets" className="btn btn-soft">{t('borrow')}</Link></div></div>
        </section>
        <Allocation parts={[[t('yourSupply'), me.supplied], [t('collateralTotal'), collateral], [t('inWallet'), inWallet]]} />
        <section className="card p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="flex items-center gap-4"><TokenIcon symbol="USDG" size={44} /><span><span className="block text-[17px] font-[550]">{t('yourSupply')}</span><span className="num text-[14px] text-muted">{t('supplyApy')} {percent(rate)}</span></span></span>
            <span className="num text-[24px] font-[550] tracking-[-0.02em]">{usd(me.supplied)}</span>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
            <span className="num text-[14px] text-muted">{t('yearly')} <span className="text-ink">{rate === undefined ? '—' : usd(BigInt(Math.floor(Number(me.supplied) * rate)))}</span></span>
            <span className="flex gap-2">{me.supplied > 0n && <Link href="/earn?tab=withdraw" className="btn btn-soft btn-sm">{t('withdraw')}</Link>}<Link href="/earn" className="btn btn-soft btn-sm">{t('supply')}</Link></span>
          </div>
        </section>
        <section><h2 className="mb-4 px-1 text-[20px] font-[550] tracking-[-0.02em]">{t('yourLoans')}</h2>
          <div className="space-y-4">
            {loans.length === 0 && <div className="card flex flex-wrap items-center justify-between gap-4 p-6 text-muted">{t('noLoans')}<Link href="/markets" className="btn btn-soft btn-sm">{t('markets')}</Link></div>}
            {loans.map(({ m, p, worth }) => (
              <div key={m.id} className="card grid gap-6 p-6 md:grid-cols-2">
                <div className="space-y-5"><div className="flex items-center gap-3.5"><TokenIcon symbol={m.symbol} size={44} /><div><p className="text-[17px] font-[550]">{m.symbol}</p><p className="num text-[14px] text-muted">{amount(p.collateral, m.decimals, 4)}</p></div></div>
                  <dl className="space-y-2.5"><Row label={t('colValue')} value={usd(worth)} /><Row label={t('debt')} value={usd(p.debt)} /></dl></div>
                <div className="flex flex-col justify-between gap-5"><HealthBar health={p.health} /><Link href={`/markets/${m.id}`} className="btn btn-soft btn-sm">{t('manage')}</Link></div>
              </div>
            ))}
          </div>
        </section>
        <WalletAssets me={me} />
        <History address={address} />
      </div>
      <div className="space-y-4">
        <KeyCard key={me.keys.keyHash} me={me} keys={me.keys} owner={owner} />
        <a href={explorer('address', me.account)} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-[14px] text-muted hover:text-ink"><span className="flex items-center gap-2"><Icon name="shield" size={17} />{t('contract').replace('Token', 'Account').replace('代币', '账户')}</span><span className="font-mono text-[13px]">{me.account.slice(0, 8)}…{me.account.slice(-6)}</span></a>
      </div>
    </div>
  );
}
