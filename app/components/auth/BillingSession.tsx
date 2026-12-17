"use client";

import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useWalletAuth } from "@/lib/wallet-auth-context";

/**
 * Has Rust make sure the signed-in account holds a billing session, once for
 * each account that signs in. Rust does nothing when there is one already.
 * Renders nothing.
 */
export default function BillingSession() {
  const { isAuthenticated, polkadotAddress } = useWalletAuth();

  useEffect(() => {
    if (!isAuthenticated || !polkadotAddress) return;
    invoke("ensure_billing_auth", { accountId: polkadotAddress }).catch((err) =>
      console.warn("[BillingSession] ensure_billing_auth failed:", err),
    );
  }, [isAuthenticated, polkadotAddress]);

  return null;
}
