'use client';
import { PrivyProvider } from '@privy-io/react-auth';
import { toSolanaWalletConnectors } from '@privy-io/react-auth/solana';
import type { ReactNode } from 'react';
import { SessionProvider } from '@/lib/session';

const APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID ?? '';
export default function Providers({ children }: { children: ReactNode }) {
  if (!APP_ID) return <div className="banner warn" role="alert">Sign-in is not configured (missing NEXT_PUBLIC_PRIVY_APP_ID). Read-only exploration still works.<div>{children}</div></div>;
  return (
    <PrivyProvider appId={APP_ID} config={{
      loginMethods: ['email', 'wallet'],
      appearance: { theme: 'light', accentColor: '#0D1B3E', walletChainType: 'solana-only', showWalletLoginFirst: false },
      embeddedWallets: { solana: { createOnLogin: 'users-without-wallets' }, ethereum: { createOnLogin: 'off' } },
      externalWallets: { solana: { connectors: toSolanaWalletConnectors() } },
    }}>
      <SessionProvider>{children}</SessionProvider>
    </PrivyProvider>
  );
}
