// SPDX-License-Identifier: MIT
'use client';

import Link from 'next/link';
import { USDG, WOKB } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { amount, usd, valueOf } from '@/lib/math';
import { type Me, useProtocol } from '@/lib/protocol';
import { useTx, wokbAbi } from '@/lib/tx';
import { Problem, TokenIcon } from './ui';

/** What the connected wallet holds and can bring in. OKB and USDG always show, the rest only when there is some. */
export function WalletAssets({ me }: { me: Me }) {
  const { t } = useLang();
  const { markets } = useProtocol();
  const tx = useTx();
  const wokb = markets.find((m) => m.asset === WOKB);
  const worth = (value: bigint, decimals: number, price?: bigint) => (price === undefined ? undefined : valueOf(value, decimals, price));
  const rows = [
    { symbol: 'OKB', value: me.okb, decimals: 18, worth: worth(me.okb, 18, wokb?.price), href: '/markets/wokb', label: t('use') },
    { symbol: 'USDG', value: me.usdg, decimals: USDG.decimals, worth: me.usdg, href: '/earn', label: t('supply') },
    ...markets.map((m, i) => ({ symbol: m.symbol, value: me.positions[i]!.wallet, decimals: m.decimals, worth: worth(me.positions[i]!.wallet, m.decimals, m.price), href: `/markets/${m.id}`, label: t('use') })).filter((r) => r.value > 0n),
  ];
  const unwrap = (value: bigint) => tx.run({ address: WOKB, abi: wokbAbi, functionName: 'withdraw', args: [value], note: { label: 'unwrap', text: `${amount(value, 18, 4)} WOKB` } });
  const text = tx.state.step === 'confirm' ? t('confirming') : tx.state.step === 'pending' ? t('pending') : t('unwrap');
  return (
    <section className="card overflow-hidden" aria-labelledby="in-wallet">
      <div className="px-6 pb-2 pt-6"><h2 id="in-wallet" className="text-[18px] font-[550]">{t('inWallet')}</h2><p className="text-[14px] text-muted">{t('inWalletText')}</p></div>
      <ul>
        {rows.map((r) => (
          <li key={r.symbol} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line px-6 py-4 first:border-0">
            <span className="flex items-center gap-3.5"><TokenIcon symbol={r.symbol} size={40} /><span><span className="num block text-[16px] font-[550]">{amount(r.value, r.decimals, 4)} {r.symbol}</span><span className="num text-[14px] text-muted">{usd(r.worth)}</span></span></span>
            <span className="flex flex-wrap gap-2">
              {r.symbol === 'WOKB' && <button type="button" disabled={tx.busy} onClick={() => void unwrap(r.value)} className="btn btn-sm text-muted hover:text-ink">{text}</button>}
              {r.value > 0n && <Link href={r.href} className="btn btn-soft btn-sm">{r.label}</Link>}
            </span>
          </li>
        ))}
      </ul>
      {tx.state.step === 'error' && <div className="px-6 pb-5"><Problem>{tx.state.message}</Problem></div>}
      {me.usdg === 0n && <p className="border-t border-line px-6 py-4 text-[14px] text-muted">{t('getUsdg')}</p>}
    </section>
  );
}
