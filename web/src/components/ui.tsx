// SPDX-License-Identifier: MIT
'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Address } from 'viem';
import { useConnection } from 'wagmi';
import { LIVE, chain, explorer } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { health as healthText, riskOf } from '@/lib/math';
import type { useTx } from '@/lib/tx';
import { WalletButton } from './Wallet';

const icons = {
  key: <><circle cx="8" cy="15" r="4.5" /><path d="M11.2 11.8 20 3M16.5 6.5l3 3M14 9l2 2" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 7.800-8 9-4.600-1.200-8-4.500-8-9V6Z" /><path d="m8.800 12 2.200 2.200 4.200-4.400" /></>,
  layers: <><path d="m12 3 9 5-9 5-9-5Z" /><path d="m3 12.500 9 5 9-5" /><path d="m3 17 9 5 9-5" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.500 2" /></>,
  percent: <><path d="M5 19 19 5" /><circle cx="7" cy="7" r="2.500" /><circle cx="17" cy="17" r="2.500" /></>,
  wallet: <><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M3 10h18M16 14.500h2" /></>,
  arrow: <path d="M4 12h16M14 6l6 6-6 6" />,
  check: <path d="m5 12.500 4.500 4.500L19 7.500" />,
};
export function Icon({ name, size = 20 }: { name: keyof typeof icons; size?: number }) {
  return <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">{icons[name]}</svg>;
}

const tokens: Record<string, [ground: string, mark: ReactNode]> = {
  USDG: ['#2f8f6b', <path key="u" d="M20.500 12.200c-.900-1.600-2.500-2.400-4.500-2.400-2.600 0-4.400 1.200-4.400 3 0 4.200 9 2 9 6.300 0 1.900-1.900 3.100-4.600 3.100-2.200 0-4-.900-4.900-2.600M16 7.500v17" fill="none" stroke="#fff" strokeWidth="2.200" strokeLinecap="round" />],
  WOKB: ['#f5f5f6', <path key="o" d="M9 9h5v5H9zM18 9h5v5h-5zM13.500 13.500h5v5h-5zM9 18h5v5H9zM18 18h5v5h-5z" fill="#0b0b0d" />],
  xETH: ['#6f83e8', <g key="e" fill="#fff"><path d="m16 6 6 10-6 3.600L10 16Z" opacity=".95" /><path d="m10 18 6 8 6-8-6 3.600Z" opacity=".75" /></g>],
  xSOL: ['#2a2a31', <g key="s"><path d="M11.500 9.500H23l-2.500 3H9zM9 14.600h11.500l2.500 3H11.500zM11.500 19.700H23l-2.500 3H9z" fill="url(#sol)" /><defs><linearGradient id="sol" x1="9" y1="23" x2="23" y2="9" gradientUnits="userSpaceOnUse"><stop stopColor="#a15cf5" /><stop offset="1" stopColor="#3ee6a8" /></linearGradient></defs></g>],
};
export function TokenIcon({ symbol, size = 36 }: { symbol: string; size?: number }) {
  const [ground, mark] = tokens[symbol === 'OKB' ? 'WOKB' : symbol] ?? ['#2a2a30', <text key="t" x="16" y="21" textAnchor="middle" fontSize="14" fontWeight="600" fill="#fff">{symbol.replace(/^[wx]+(?=[A-Z])/, '')[0]}</text>];
  return <svg aria-hidden width={size} height={size} viewBox="0 0 32 32" className="shrink-0"><circle cx="16" cy="16" r="16" fill={ground} />{mark}</svg>;
}

export function Stat({ label, value, icon }: { label: string; value: ReactNode; icon?: ReactNode }) {
  return (
    <div>
      <p className="text-[14px] text-muted">{label}</p>
      <p className="num mt-1.5 flex items-center gap-2 text-[26px] font-[550] leading-tight tracking-[-0.02em]">{icon}{value}</p>
    </div>
  );
}

export function Row({ label, value, next }: { label: string; value: ReactNode; next?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 text-[14px]">
      <dt className="text-muted">{label}</dt>
      <dd className="num flex items-center gap-2 text-right">
        {next !== undefined ? <><span className="text-muted">{value}</span><span className="text-muted"><Icon name="arrow" size={13} /></span><span>{next}</span></> : value}
      </dd>
    </div>
  );
}

export function Tabs<T extends string>({ items, active, onChange }: { items: { id: T; label: string }[]; active: T; onChange: (id: T) => void }) {
  return (
    <div className="flex gap-1 rounded-full bg-[#0e0e11] p-1" role="tablist">
      {items.map((i) => (
        <button key={i.id} type="button" role="tab" aria-selected={i.id === active} onClick={() => onChange(i.id)}
          className={`min-h-10 flex-1 rounded-full px-3 text-[14px] font-[550] transition-colors ${i.id === active ? 'bg-[#2a2a30] text-ink shadow-[inset_0_1px_0_#ffffff14]' : 'text-muted hover:text-ink'}`}>{i.label}</button>
      ))}
    </div>
  );
}

export function AmountInput({ value, symbol, note, usd, onChange, onMax }: { value: string; symbol: string; note: string; usd?: string; onChange: (text: string) => void; onMax: () => void }) {
  const { t } = useLang();
  return (
    <div className="well p-5">
      <div className="flex items-center gap-3">
        <input type="text" inputMode="decimal" autoComplete="off" placeholder="0.00" aria-label={t('amount')} value={value} onChange={(e) => onChange(e.target.value.replace(',', '.'))}
          className="num w-full min-w-0 bg-transparent text-[34px] font-[500] leading-none tracking-[-0.03em] placeholder:text-[#6c6c75]" />
        <span className="flex shrink-0 items-center gap-2 text-[16px] font-[550]"><TokenIcon symbol={symbol} size={26} />{symbol}</span>
      </div>
      <div className="num mt-4 flex items-center justify-between gap-3 text-[13px] text-muted">
        <span>{usd ?? '\u00a0'}</span>
        <span className="flex items-center gap-2">{note}<button type="button" onClick={onMax} className="rounded-full bg-[#ffffff14] px-2.5 py-1 font-[550] text-ink hover:bg-[#ffffff24]">{t('max')}</button></span>
      </div>
    </div>
  );
}

/** How far a loan is from liquidation. Always paired with the number, so colour is not the only sign. */
export function HealthBar({ health, before }: { health: bigint | undefined; before?: bigint }) {
  const { t } = useLang();
  const risk = riskOf(health);
  const tone = risk > 0.9 ? 'bg-bad' : risk > 0.75 ? 'bg-warn' : 'bg-good';
  return (
    <div>
      <div className="flex justify-between text-[14px]"><span className="text-muted">{t('health')}</span><span className="num font-[550]">{before !== undefined && healthText(before) !== healthText(health) && <span className="font-normal text-muted">{healthText(before)} → </span>}{healthText(health)}</span></div>
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#ffffff14]"><div className={`h-full rounded-full transition-[width] duration-500 ${tone}`} style={{ width: `${Math.max(risk * 100, health === undefined ? 0 : 2)}%` }} /></div>
      <div className="mt-2 flex justify-between text-[13px] text-muted"><span>{t('safe')}</span><span>{t('limit')}</span></div>
    </div>
  );
}

export const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-2xl bg-[#f08a7814] px-4 py-3 text-[14px] text-bad">{children}</p>;
export const Note = ({ children }: { children: ReactNode }) => <p className="rounded-2xl bg-[#e9c98a12] px-4 py-3 text-[14px] text-warn">{children}</p>;

/** The one button of a form: not deployed, connect, create an account, or the action itself. */
export function Action({ label, disabled, tx, needsAccount = false, signed }: { label: string; disabled: boolean; tx: ReturnType<typeof useTx>; needsAccount?: boolean; /** Contract that will check a post-quantum signature. */ signed?: Address }) {
  const { t } = useLang();
  const { address, chainId } = useConnection();
  let button: ReactNode;
  if (!LIVE) button = <button type="button" disabled className="btn btn-main w-full">{t('unavailable')}</button>;
  else if (!address || chainId !== chain.id) button = <WalletButton full />;
  else if (needsAccount) button = <Link href="/account" className="btn btn-main w-full">{t('needAccount')}</Link>;
  else {
    const text = tx.state.step === 'confirm' ? t('confirming') : tx.state.step === 'pending' ? t('pending') : label;
    button = <button type="submit" disabled={disabled || tx.busy} className="btn btn-main w-full">{text}</button>;
  }
  return (
    <div>
      {signed && tx.state.step !== 'done' && (
        <div className="mb-4 rounded-2xl bg-[#ffffff0a] px-4 py-3 text-[13px] leading-5 text-muted">
          <p className="font-[550] text-ink">{t('simTitle')}</p>
          <p className="mt-1">{t('simText')} <span className="num font-mono text-[12px] text-ink">{signed.slice(0, 8)}…{signed.slice(-6)}</span></p>
        </div>
      )}
      {button}
      <div aria-live="polite" className="text-[14px]">
        {tx.state.step === 'error' && <div className="mt-3 break-words"><Problem>{tx.state.message}</Problem></div>}
        {(tx.state.step === 'done' || tx.hash) && (
          <p className="mt-3 flex items-center justify-center gap-3">
            {tx.state.step === 'done' && <span className="flex items-center gap-1.5 text-good"><Icon name="check" size={16} />{t('done')}</span>}
            {tx.hash && <a className="text-muted underline underline-offset-4 hover:text-ink" href={explorer('tx', tx.hash)} target="_blank" rel="noopener noreferrer">{t('viewTx')}</a>}
          </p>
        )}
      </div>
      <p className="mt-4 text-center text-[13px] text-muted">{t('unaudited')} <Link href="/docs" className="underline underline-offset-4 hover:text-ink">{t('risks')}</Link></p>
    </div>
  );
}
