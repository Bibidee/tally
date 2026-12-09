/** Pure wallet-selection rules for signing, kept free of React so they can be unit tested. */
export interface SignerWallet { address: string }

/**
 * Choose the wallet that must sign. If the user selected an address, ONLY that wallet may sign: silently falling back to a
 * different wallet would make the user approve a transaction for an account they did not choose.
 */
export function pickSigningWallet<T extends SignerWallet>(wallets: T[], selected: string | null): T {
  if (wallets.length === 0) throw new SignerError('NO_WALLET', 'No connected wallet can sign. Sign in again or connect a wallet.');
  if (selected) {
    const w = wallets.find(x => x.address === selected);
    if (!w) throw new SignerError('WALLET_NOT_CONNECTED', 'The selected wallet is not connected in this browser session. Reconnect it, or pick another wallet.');
    return w;
  }
  if (wallets.length > 1) throw new SignerError('WALLET_AMBIGUOUS', 'More than one wallet is connected. Pick which one should sign.');
  return wallets[0]!;
}

export class SignerError extends Error { constructor(public code: string, message: string) { super(message); } }

/** The wallet that signs must be the payer the server prepared the transaction for (fee payer / first account key). */
export function assertSignerIsPayer(wallet: SignerWallet, payer: string) {
  if (wallet.address !== payer) throw new SignerError('WALLET_MISMATCH', 'This transaction was prepared for a different wallet than the one selected.');
}
