import { useWalletAuth } from "@/app/lib/wallet-auth-context";

/**
 * The signed-in address, or null where no account provider is mounted (a
 * surface rendered alone). `useWalletAuth` reads its context before it
 * throws, so the hook order is the same either way.
 */
export function useAccountAddress(): string | null {
  try {
    return useWalletAuth().polkadotAddress;
  } catch {
    return null;
  }
}
