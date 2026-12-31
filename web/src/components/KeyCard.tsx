// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import { accountAbi } from '@/lib/abi';
import { useLang } from '@/lib/i18n';
import type { Me, TwoKeys } from '@/lib/protocol';
import { type KeyOwner, type QuantumKey, actions, digestOf, keyHashOf, sign } from '@/lib/quantum';
import { useSigner } from '@/lib/signer';
import { useTx } from '@/lib/tx';
import { KeyFields, NewKey } from './KeyFile';
import { Action, Icon, Note, Problem, Row } from './ui';

/** State of the second key, and the three things that can be done with it. */
export function KeyCard({ me, keys, owner }: { me: Me; keys: TwoKeys; owner: KeyOwner }) {
  const { t } = useLang();
  const [mode, setMode] = useState<'none' | 'replace' | 'lost'>('none');
  const [fresh, setFresh] = useState<QuantumKey>();
  const signer = useSigner();
  const tx = useTx();
  const account = { address: me.account, abi: accountAbi };
  const pending = keys.readyAt > 0n;
  const ready = pending && BigInt(Math.floor(Date.now() / 1000)) >= keys.readyAt;
  const close = () => { setMode('none'); setFresh(undefined); signer.reset(); };

  const accept = (key: QuantumKey) => sign(key, digestOf(owner, keyHashOf(key), keys.nonce, actions.accept()));
  async function rotate() {
    if (!fresh) return;
    const done = await signer.withKey(({ publicKey, sign: approve, deadline }) =>
      tx.run({ ...account, functionName: 'rotateKey', args: [deadline, publicKey, approve(actions.rotate(keyHashOf(fresh), deadline)), fresh.publicKey, accept(fresh)], note: { label: 'replace' } }));
    if (done) close();
  }
  async function recover() {
    if (fresh && (await tx.run({ ...account, functionName: 'requestRecovery', args: [fresh.publicKey, accept(fresh)], note: { label: 'start' } }))) close();
  }
  const cancel = () => signer.withKey(({ publicKey, sign: approve }) =>
    tx.run({ ...account, functionName: 'cancelRecovery', args: [publicKey, approve(actions.cancelRecovery(keys.pendingKeyHash))], note: { label: 'cancel' } }));

  const keyForm = (label: string, run: () => Promise<unknown>) => (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void run(); }}>
      <p className="font-[550]">{t('current')}</p>
      <KeyFields value={signer.file} onChange={signer.setFile} />
      {signer.problem && <Problem>{t(signer.problem)}</Problem>}
      <Action tx={tx} signed={signer.ready ? me.account : undefined} disabled={signer.busy || !signer.ready} label={signer.busy && !tx.busy ? t('working') : label} />
    </form>
  );
  return (
    <section className="card space-y-5 p-6" aria-labelledby="second-key">
      <div className="flex items-start gap-4"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#ffffff12]"><Icon name="key" size={23} /></span><div><h2 id="second-key" className="text-[18px] font-[550]">{t('secondKey')}</h2><p className="text-[14px] text-muted">{t('keyText')}</p></div></div>
      <dl className="space-y-3">
        <Row label="ID" value={<span className="font-mono text-[13px]">{keys.keyHash.slice(0, 8)}…{keys.keyHash.slice(-6)}</span>} />
        <Row label={t('recState')} value={keys.recoveryDelay ? `${keys.recoveryDelay / 86_400n} ${t('days')}` : t('off')} />
        {pending && <Row label={t('ready')} value={new Date(Number(keys.readyAt) * 1000).toLocaleString()} />}
      </dl>
      {pending ? (
        <><Note>{t('recPending')}</Note>
          {ready && <button type="button" className="btn btn-soft w-full" disabled={tx.busy} onClick={() => void tx.run({ ...account, functionName: 'executeRecovery', args: [], note: { label: 'finish' } })}>{t('finish')}</button>}
          {keyForm(t('cancel'), cancel)}</>
      ) : mode === 'none' ? (
        <div className="grid gap-3"><button type="button" className="btn btn-soft" onClick={() => { tx.reset(); setMode('replace'); }}>{t('replace')}</button>
          <button type="button" className="min-h-10 text-[14px] text-muted hover:text-ink" onClick={() => { tx.reset(); setMode('lost'); }}>{t('lost')}</button></div>
      ) : (
        <div className="space-y-5 border-t border-line pt-5">
          <p className="text-[14px] text-muted">{t(mode === 'replace' ? 'replaceText' : keys.recoveryDelay ? 'lostText' : 'lostOff')}</p>
          {mode === 'lost' && !keys.recoveryDelay ? null : !fresh ? <NewKey owner={owner} onReady={setFresh} /> : mode === 'replace' ? keyForm(t('replace'), rotate) : (
            <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void recover(); }}><p className="flex items-center gap-2 text-good"><Icon name="check" size={18} />{t('opened')}</p><Action tx={tx} signed={me.account} disabled={false} label={t('start')} /></form>
          )}
          <button type="button" className="w-full text-[14px] text-muted hover:text-ink" onClick={close}>{t('back')}</button>
        </div>
      )}
    </section>
  );
}
