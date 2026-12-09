import type { Metadata } from 'next';
export const metadata: Metadata = { robots: { index: false, follow: false }, title: 'TALLY sample screens' };
export default function L({ children }: { children: React.ReactNode }) { return children; }
