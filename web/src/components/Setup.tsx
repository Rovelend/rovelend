// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import { factoryAbi } from '@/lib/abi';
import { FACTORY } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import { type KeyOwner, type QuantumKey, actions, digestOf, keyHashOf, sign } from '@/lib/quantum';
import { useTx } from '@/lib/tx';
import { NewKey } from './KeyFile';
import { Action, Icon } from './ui';

/** First visit: make a key, prove that the backup opens, create the account. */
export function Setup({ owner }: { owner: KeyOwner }) {
  const { t } = useLang();
  const tx = useTx();
  const [key, setKey] = useState<QuantumKey>();
  const [part, setPart] = useState<1 | 2>(1);
  const [days, setDays] = useState(30);
  const step = key ? 3 : part;

  async function create() {
    if (!key) return;
    const delay = BigInt(days) * 86_400n;
    const signature = sign(key, digestOf(owner, keyHashOf(key), 0n, actions.register(delay)));
    await tx.run({ address: FACTORY!, abi: factoryAbi, functionName: 'create', args: [delay, key.publicKey, signature], note: { label: 'open' } });
  }
  const choice = (on: boolean) => `block cursor-pointer rounded-[18px] p-4 text-[15px] transition-shadow ${on ? 'bg-[#ffffff0f] shadow-[inset_0_0_0_1.5px_#ffffff8c]' : 'shadow-[inset_0_0_0_1px_var(--line)] hover:bg-[#ffffff08]'}`;
  return (
    <div className="mx-auto max-w-[520px]">
      <h1 className="text-center text-[34px] font-[550] leading-tight tracking-[-0.03em]">{t('setupTitle')}</h1>
      <p className="mx-auto mt-3 max-w-[30em] text-center text-muted">{t('setupText')}</p>
      <ol className="mt-9 grid grid-cols-3 gap-2 text-[14px]">
        {(['step1', 'step2', 'step3'] as const).map((name, i) => (
          <li key={name} aria-current={step === i + 1 ? 'step' : undefined} className={step >= i + 1 ? 'text-ink' : 'text-muted'}>
            <span className={`mb-2.5 block h-1 rounded-full transition-colors duration-500 ${step >= i + 1 ? 'bg-ink' : 'bg-[#ffffff1f]'}`} />{t(name)}
          </li>
        ))}
      </ol>
      <div className="card mt-6 p-6 md:p-8">
        {!key ? <NewKey owner={owner} onReady={setKey} onStep={setPart} /> : (
          <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <p className="flex items-center gap-2 text-good"><Icon name="check" size={18} />{t('opened')}</p>
            <fieldset className="space-y-3">
              <legend className="mb-3 font-[550]">{t('recovery')}</legend>
              <label className={choice(days > 0)}>
                <input type="radio" name="recovery" className="sr-only" checked={days > 0} onChange={() => setDays(30)} />
                {t('recOn')}{' '}
                <select aria-label={t('recovery')} className="mx-1 rounded-full bg-[#2a2a30] px-3 py-1.5" value={days || 30} disabled={!days} onChange={(e) => setDays(Number(e.target.value))}>{[14, 30, 90].map((d) => <option key={d} value={d}>{d}</option>)}</select>{' '}{t('days')}
                {days > 0 && <span className="mt-2.5 block text-[14px] text-warn">{t('recWarn')}</span>}
              </label>
              <label className={choice(days === 0)}><input type="radio" name="recovery" className="sr-only" checked={days === 0} onChange={() => setDays(0)} />{t('recOff')}</label>
            </fieldset>
            <Action tx={tx} signed={FACTORY} disabled={false} label={t('open')} />
          </form>
        )}
      </div>
    </div>
  );
}
