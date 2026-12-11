import type { Metadata, Viewport } from 'next';
import './globals.css';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import Providers from './providers';
import Shell from '@/components/Shell';

export const metadata: Metadata = { title: 'TALLY: personal finance for on-chain money', description: 'See what your on-chain money can actually pay for, in your own currency, plan bills against it, get paid, pay exactly, and earn, on Solana mainnet.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}><body><a className="skip" href="#main">Skip to content</a><Providers><Shell>{children}</Shell></Providers></body></html>);
}
