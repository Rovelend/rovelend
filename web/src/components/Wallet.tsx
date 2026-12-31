// SPDX-License-Identifier: MIT
'use client';

import { useEffect, useRef, useState } from 'react';
import { useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from 'wagmi';
import { chain } from '@/lib/config';
import { useLang } from '@/lib/i18n';

export function WalletButton({ full = false }: { full?: boolean }) {
  const { t } = useLang();
  const { address, chainId } = useConnection();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();
  // Browser wallets announce themselves; the generic entry is only a fallback for older ones.
  const found = useConnectors();
  const named = found.filter((c) => c.id !== 'injected');
  const wallets = named.length ? named : found;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const wrong = address && chainId !== chain.id;
  const style = `btn btn-main ${full ? 'w-full' : 'btn-sm'}`;
  if (wrong) return <button type="button" className={style} onClick={() => switchChain.mutate({ chainId: chain.id })}>{t('switchNet')}</button>;
  return (
    <div ref={box} className={`relative ${full ? 'w-full' : ''}`}>
      <button type="button" className={address ? 'btn btn-soft btn-sm num' : style} aria-expanded={open} onClick={() => setOpen(!open)}>
        {address ? `${address.slice(0, 6)}…${address.slice(-4)}` : t('connect')}
      </button>
      {open && (
        <div className="card enter absolute right-0 z-40 mt-2 w-64 !bg-raised p-2 text-[14px]">
          {address ? (
            <button type="button" className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-[#ffffff12]" onClick={() => { disconnect.mutate(); setOpen(false); }}>{t('disconnect')}</button>
          ) : typeof window !== 'undefined' && (named.length > 0 || 'ethereum' in window) ? (
            wallets.map((c) => (
              <button key={c.uid} type="button" className="flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left hover:bg-[#ffffff12]"
                onClick={() => { connect.mutate({ connector: c, chainId: chain.id }); setOpen(false); }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the wallet supplies a data: URL */}
                {c.icon?.startsWith('data:image/') && <img src={c.icon} alt="" width={24} height={24} className="rounded-md" />}{c.name}</button>
            ))
          ) : <p className="px-3 py-3 text-muted">{t('noWallet')}</p>}
        </div>
      )}
    </div>
  );
}
