// SPDX-License-Identifier: MIT
'use client';

import { useLang } from '@/lib/i18n';
import { percent, rateAt } from '@/lib/math';
import { useProtocol } from '@/lib/protocol';

const W = 640, H = 220, L = 44, B = 30, T = 14;
const x = (u: number) => L + u * (W - L - 8);
const y = (r: number) => T + (1 - r) * (H - T - B);

/** Borrow rate at every utilization, with the pool's position now. */
export function RateCurve() {
  const { t } = useLang();
  const { pool } = useProtocol();
  const now = pool ? Math.min(1, Number(pool.utilization) / 1e18) : undefined;
  const line = [0, 0.8, 1].map((u, i) => `${i ? 'L' : 'M'}${x(u)} ${y(rateAt(u))}`).join('');
  return (
    <section className="card p-6 md:p-7">
      <div className="flex flex-wrap justify-between gap-x-8 gap-y-1"><h2 className="text-[18px] font-[550]">{t('curve')}</h2>
        {now !== undefined && <p className="num text-[14px] text-muted">{t('now')}: {t('utilization')} <span className="text-ink">{percent(now, 1)}</span>, {t('borrowApy').replace('APY', 'APR')} <span className="text-ink">{percent(rateAt(now))}</span></p>}</div>
      <p className="mt-1 text-[14px] text-muted">{t('curveText')}</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="num mt-5 w-full" role="img" aria-label={`${t('curve')}: 2% / 12% (80%) / 92% (100%)`}>
        <defs><linearGradient id="under" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff" stopOpacity=".16" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
        {[0, 0.5, 1].map((r) => <g key={r}><path d={`M${L} ${y(r)}H${W - 8}`} stroke="#ffffff14" /><text x={L - 10} y={y(r) + 4} textAnchor="end" fontSize="13" fill="#a0a0a9">{r * 100}%</text></g>)}
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((u) => <text key={u} x={x(u)} y={H - 6} textAnchor={u === 1 ? 'end' : 'middle'} fontSize="13" fill="#a0a0a9">{Math.round(u * 100)}%</text>)}
        <path d={`${line}L${x(1)} ${y(0)}L${x(0)} ${y(0)}Z`} fill="url(#under)" /><path d={line} fill="none" stroke="#f5f5f6" strokeWidth="2.5" strokeLinejoin="round" />
        {now !== undefined && <g><path d={`M${x(now)} ${T}V${y(0)}`} stroke="#ffffff59" strokeDasharray="3 5" /><circle cx={x(now)} cy={y(rateAt(now))} r="6" fill="#0b0b0d" stroke="#fff" strokeWidth="2.5" /></g>}
      </svg>
    </section>
  );
}
