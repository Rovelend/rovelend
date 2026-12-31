// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import { type Address, isAddress, isAddressEqual, zeroAddress } from 'viem';
import { useConnection } from 'wagmi';
import { POOL } from '@/lib/config';
import { useLang } from '@/lib/i18n';
import type { useSigner } from '@/lib/signer';
import { KeyFields } from './KeyFile';
import { Icon, Problem } from './ui';

/** Where money goes: the connected wallet unless the user types another address. */
export function useReceiver(account?: Address) {
  const { address } = useConnection();
  const [typed, setTyped] = useState<string>();
  const value = typed ?? address ?? '';
  const valid = isAddress(value) && ![account, POOL, zeroAddress].some((x) => x && isAddressEqual(x, value));
  return { value, valid, set: setTyped };
}

/** The part of a form that asks for the second key. */
export function BothKeys({ signer, to }: { signer: ReturnType<typeof useSigner>; to?: ReturnType<typeof useReceiver> }) {
  const { t } = useLang();
  return (
    <fieldset className="enter space-y-4 border-t border-line pt-5">
      <legend className="sr-only">{t('both')}</legend>
      <p className="flex items-center gap-2 text-[14px] font-[550]"><Icon name="wallet" size={17} />+<Icon name="key" size={17} />{t('both')}</p>
      {to && (
        <label className="block">
          <span className="text-[14px] text-muted">{t('receiver')}</span>
          <span className="well mt-2 block px-4"><input spellCheck={false} autoComplete="off" value={to.value} onChange={(e) => to.set(e.target.value.trim())} className="h-12 w-full bg-transparent font-mono text-[12px] tracking-[-0.02em]" /></span>
          {!to.valid && <span className="mt-2 block text-[13px] text-warn">{t('badAddress')}</span>}
        </label>
      )}
      <KeyFields value={signer.file} onChange={signer.setFile} />
      {signer.problem && <Problem>{t(signer.problem)}</Problem>}
    </fieldset>
  );
}
