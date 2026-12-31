// SPDX-License-Identifier: MIT
import { notFound } from 'next/navigation';
import { MarketView } from '@/components/MarketView';
import { MARKETS } from '@/lib/config';

export const dynamicParams = false;
export const generateStaticParams = () => MARKETS.map((m) => ({ id: m.id }));
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return { title: MARKETS.find((m) => m.id === id)?.symbol };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!MARKETS.some((m) => m.id === id)) notFound();
  return <MarketView id={id} />;
}
