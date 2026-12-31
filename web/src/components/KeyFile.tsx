// SPDX-License-Identifier: MIT
'use client';

import { useState } from 'react';
import { type Key, useLang } from '@/lib/i18n';
import { type KeyOwner, type QuantumKey, KeyFileProblem, MIN_PASSWORD, createKeyFile, openKeyFile } from '@/lib/quantum';
import { Icon, Note, Problem } from './ui';

export interface KeyInput {
  text: string;
  name: string;
  password: string;
}
export const emptyKeyInput: KeyInput = { text: '', name: '', password: '' };
export const keyProblem = (error: unknown): Key | undefined => (error instanceof KeyFileProblem ? error.code : undefined);

function Password({ label, hint, value, onChange, fresh = false }: { label: string; hint?: string; value: string; onChange: (v: string) => void; fresh?: boolean }) {
  return (
    <label className="block">
      <span className="text-[14px] text-muted">{label}</span>
      <span className="well mt-2 block px-4"><input type="password" autoComplete={fresh ? 'new-password' : 'off'} value={value} onChange={(e) => onChange(e.target.value)} className="h-12 w-full bg-transparent text-[16px]" /></span>
      {hint && <span className="mt-2 block text-[13px] text-muted">{hint}</span>}
    </label>
  );
}

/** Key file and its password. Both stay in memory only. */
export function KeyFields({ value, onChange }: { value: KeyInput; onChange: (v: KeyInput) => void }) {
  const { t } = useLang();
  return (
    <div className="space-y-4">
      <div>
        <span className="text-[14px] text-muted">{t('file')}</span>
        <label className="well mt-2 flex min-h-12 cursor-pointer items-center justify-between gap-4 py-2 pl-4 pr-2 text-[14px] hover:bg-[#121216]">
          <span className="flex min-w-0 items-center gap-2.5"><Icon name="key" size={18} /><span className="truncate text-muted">{value.name || '—'}</span></span>
          <span className="shrink-0 rounded-full bg-[#ffffff14] px-3.5 py-2 font-[550]">{t('choose')}</span>
          <input type="file" accept=".json,application/json" className="sr-only"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file && file.size < 10_000) onChange({ ...value, text: await file.text(), name: file.name });
              else if (file) onChange({ ...value, text: '?', name: file.name });
            }} />
        </label>
        <details className="mt-2 text-[13px] text-muted">
          <summary className="cursor-pointer">{t('paste')}</summary>
          <div className="well mt-2 p-3"><textarea aria-label={t('paste')} rows={3} spellCheck={false} className="w-full resize-none bg-transparent font-mono text-[12px] text-ink"
            value={value.name ? '' : value.text} onChange={(e) => onChange({ ...value, text: e.target.value, name: '' })} /></div>
        </details>
      </div>
      <Password label={t('password')} value={value.password} onChange={(password) => onChange({ ...value, password })} />
    </div>
  );
}

function download(text: string, owner: KeyOwner) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `rovelend-key-${owner.owner.slice(2, 8)}-${JSON.parse(text).keyHash.slice(2, 8)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Makes a key file and hands the key over only after the saved copy has been opened again. */
export function NewKey({ owner, onReady, onStep }: { owner: KeyOwner; onReady: (key: QuantumKey) => void; onStep?: (step: 1 | 2) => void }) {
  const { t } = useLang();
  const [step, setStep] = useState<'create' | 'save' | 'open'>('create');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [text, setText] = useState('');
  const [input, setInput] = useState(emptyKeyInput);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<Key>();

  const move = (next: typeof step) => { setStep(next); onStep?.(next === 'open' ? 2 : 1); };

  async function work(job: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await job();
    } catch (e) {
      setError(keyProblem(e) ?? 'badFile');
    }
    setBusy(false);
  }

  const create = () => work(async () => {
    const file = await createKeyFile(owner, password);
    setText(file.text);
    setPassword('');
    setRepeat('');
    download(file.text, owner);
    move('save');
  });
  const open = () => work(async () => {
    const key = await openKeyFile(owner, input.text, input.password);
    setText('');
    setInput(emptyKeyInput);
    onReady(key);
  });

  if (step === 'create') {
    const differ = repeat !== '' && repeat !== password;
    return (
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Password fresh label={t('password')} hint={t('passwordRule')} value={password} onChange={setPassword} />
        <Password fresh label={t('repeat')} hint={differ ? t('mismatch') : undefined} value={repeat} onChange={setRepeat} />
        <button type="submit" className="btn btn-main w-full" disabled={busy || password.length < MIN_PASSWORD || repeat !== password}>{t(busy ? 'working' : 'create')}</button>
        <button type="button" className="w-full text-[14px] text-muted hover:text-ink" onClick={() => move('open')}>{t('have')}</button>
      </form>
    );
  }
  if (step === 'save') {
    return (
      <div className="space-y-5">
        <Note>{t('store')}</Note>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className="btn btn-soft !px-3" onClick={() => download(text, owner)}>{t('download')}</button>
          <button type="button" className="btn btn-soft !px-3" onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); }}>{t(copied ? 'copied' : 'copy')}</button>
        </div>
        <button type="button" className="btn btn-main w-full" onClick={() => move('open')}>{t('saved')}</button>
      </div>
    );
  }
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void open(); }}>
      <KeyFields value={input} onChange={setInput} />
      {error && <Problem>{t(error)}</Problem>}
      <button type="submit" className="btn btn-main w-full" disabled={busy || !input.text || !input.password}>{t(busy ? 'working' : 'check')}</button>
      <button type="button" className="w-full text-[14px] text-muted hover:text-ink" onClick={() => { setError(undefined); move('create'); }}>{t('fresh')}</button>
    </form>
  );
}
