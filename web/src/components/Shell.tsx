// SPDX-License-Identifier: MIT
'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { LIVE, TOKEN, chain } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { useProtocol } from '@/lib/protocol';
import { Icon } from './ui';
import { WalletButton } from './Wallet';

const LINKS = ['account', 'markets', 'earn', 'docs'] as const;

export function Shell({ children }: { children: ReactNode }) {
  const { t, lang, setLang } = useLang();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const { pool, failed } = useProtocol();
  const home = path === '/';
  const links = LINKS.map((name) => {
    const active = path.startsWith(`/${name}`);
    return (
      <Link key={name} href={`/${name}`} onClick={() => setOpen(false)} aria-current={active ? 'page' : undefined}
        className={`rounded-full px-4 py-2.5 text-[15px] font-[500] transition-colors ${active ? 'bg-[#ffffff14] text-ink' : 'text-muted hover:text-ink'}`}>{t(name)}</Link>
    );
  });
  return (
    <div className="flex min-h-screen flex-col">
      <header className={`sticky top-0 z-30 ${home ? 'bg-[#0b0b0d99]' : 'bg-[#0b0b0dcc]'} backdrop-blur-xl`}>
        <div className="wrap flex h-[76px] items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5 text-[19px] font-[550] tracking-[-0.02em] sm:text-[21px]"><Image src="/mark-light.png" alt="" width={46} height={30} priority className="max-sm:w-9" />Rovelend</Link>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">{links}</nav>
          <div className="flex items-center gap-2">
            <button type="button" className="hidden min-h-10 rounded-full px-3 text-[14px] text-muted hover:text-ink sm:block" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>{lang === 'en' ? '中文' : 'EN'}</button>
            {home ? <Link href="/account" className="btn btn-main btn-sm max-sm:!hidden">{t('launch')}<Icon name="arrow" size={16} /></Link> : <WalletButton />}
            <button type="button" aria-label={t('menu')} aria-expanded={open} onClick={() => setOpen(!open)} className="btn btn-soft btn-sm !w-10 !px-0 lg:hidden">
              <svg aria-hidden width="18" height="18" viewBox="0 0 18 18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d={open ? 'M4 4l10 10M14 4 4 14' : 'M3 6h12M3 12h12'} /></svg>
            </button>
          </div>
        </div>
        {open && <nav className="wrap flex flex-col gap-1 pb-5 lg:hidden" aria-label="Mobile">{links}
          <button type="button" className="px-4 py-2.5 text-left text-[15px] text-muted sm:hidden" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>{lang === 'en' ? '中文' : 'English'}</button></nav>}
      </header>
      {(!LIVE || pool?.paused || failed) && (
        <div className="wrap relative z-10 pb-3 text-[14px]">
          {!LIVE && <p className="rounded-2xl bg-[#1a1a1e] px-4 py-3 text-muted">{t('notLive')}</p>}
          {pool?.paused && <p className="rounded-2xl bg-[#1a1a1e] px-4 py-3 text-warn">{t('pausedNote')}</p>}
          {failed && <p role="alert" className="mt-2 rounded-2xl bg-[#1a1a1e] px-4 py-3 text-bad">{t('rpcError')}</p>}
        </div>
      )}
      <main className="enter flex-1" key={path}>{children}</main>
      <footer className="mt-24 border-t border-line">
        <div className="wrap flex flex-col justify-between gap-5 py-9 text-[14px] text-muted md:flex-row md:items-center">
          <span className="flex items-center gap-3"><Image src="/mark-light.png" alt="" width={34} height={22} />© 2026 Rovelend</span>
          <nav className="flex flex-wrap items-center gap-6" aria-label="Footer">
            <span className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-ink" />{chain.name}</span>
            {(['docs', 'terms', 'privacy'] as const).map((n) => <Link key={n} href={`/${n}`} className="hover:text-ink">{t(n)}</Link>)}
            <a href={`https://www.okx.com/web3/explorer/xlayer/token/${TOKEN}`} target="_blank" rel="noopener noreferrer" title={TOKEN} className="hover:text-ink">ROVELEND {TOKEN.slice(0, 6)}…{TOKEN.slice(-4)}</a>
            <a href="https://x.com/rovelend_xyz" target="_blank" rel="noopener noreferrer" aria-label="Rovelend on X" className="-m-2 p-2 hover:text-ink">
              <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23Zm-1.16 17.52h1.83L7.08 4.13H5.12Z" /></svg>
            </a>
            <a href="https://t.me/+A1qOwM1tcoZjODZi" target="_blank" rel="noopener noreferrer" aria-label="Rovelend community on Telegram" className="-m-2 p-2 hover:text-ink">
              <svg aria-hidden width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M21.9 4.3 18.7 19.5c-.24 1.07-.88 1.33-1.78.83l-4.9-3.62-2.37 2.28c-.26.26-.48.48-.99.48l.35-5 9.1-8.22c.4-.35-.08-.55-.61-.2L6.25 13.14 1.4 11.62c-1.05-.33-1.07-1.05.22-1.56L20.55 2.76c.88-.33 1.65.2 1.35 1.54Z" /></svg>
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
