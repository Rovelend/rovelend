// SPDX-License-Identifier: MIT
import type { Metadata } from 'next';
import { Figtree } from 'next/font/google';
import type { ReactNode } from 'react';
import { Shell } from '@/components/Shell';
import { Providers } from './providers';
import './globals.css';

const figtree = Figtree({ variable: '--font-figtree', subsets: ['latin'] });
const title = 'Rovelend: post-quantum lending on X Layer';
const description = 'Lend and borrow USDG on X Layer. Withdrawals and loans need your wallet and a second, post-quantum key.';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  title: { default: title, template: '%s | Rovelend' },
  description,
  openGraph: { title, description, images: ['/share.jpg'] },
  twitter: { card: 'summary_large_image', site: '@rovelend_xyz' },
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={figtree.variable}>
      <body><Providers><Shell>{children}</Shell></Providers></body>
    </html>
  );
}
