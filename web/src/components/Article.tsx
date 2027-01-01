// SPDX-License-Identifier: MIT
'use client';

import { useLang } from '@/lib/i18n';

export interface Text {
  title: string;
  sections: [heading: string, body: string][];
}

export function Article({ en, zh, contents = false }: { en: Text; zh: Text; contents?: boolean }) {
  const { lang } = useLang();
  const text = lang === 'zh' ? zh : en;
  return (
    <div className="wrap grid gap-12 pt-10 lg:grid-cols-[220px_1fr]">
      <nav aria-label={text.title} className="hidden lg:block">
        {contents && <ul className="sticky top-24 space-y-1 text-[14px]">{text.sections.map(([h], i) => <li key={h}><a href={`#s${i}`} className="block rounded-xl px-3 py-2 text-muted hover:bg-[#ffffff0d] hover:text-ink">{h}</a></li>)}</ul>}
      </nav>
      <article className="max-w-[680px]">
        <h1 className="text-[40px] font-[500] leading-tight tracking-[-0.03em]">{text.title}</h1>
        <div className="mt-10 space-y-11 text-[16px] leading-7 text-[#bdbdc5]">
          {text.sections.map(([h, body], i) => <section key={h} id={`s${i}`}><h2 className="text-[20px] font-[550] tracking-[-0.02em] text-ink">{h}</h2><p className="mt-3 [overflow-wrap:anywhere]">{body}</p></section>)}
        </div>
      </article>
    </div>
  );
}
