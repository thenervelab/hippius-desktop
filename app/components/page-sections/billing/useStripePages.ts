"use client";

import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

import { DRIVE_BILLING_URL } from "@/app/lib/driveOrigin";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { userFacingErrorOr } from "@/lib/utils/errorUtils";

/** One monthly amount the account can choose, from the Stripe catalogue. */
export interface ReloadOption {
  id: string;
  priceId: string;
  /** Dollars charged each period. Credits are the same number. */
  amountUsd: number;
  interval: string;
}

/** Stripe's floor for a card top-up, as the API enforces it. */
export const CARD_TOP_UP_MIN_USD = 10;

/**
 * The Stripe catalogue as amounts, cheapest first. A plan priced at zero,
 * without a price id or under the card minimum cannot be bought, so it is
 * not offered. Drive web's rule (`useAutoReload.reloadOptions`).
 */
export function reloadOptions(
  plans: { id: string; price_id: string; amount: number | string; interval?: string }[],
): ReloadOption[] {
  return plans
    .filter((plan) => Boolean(plan.price_id) && Number(plan.amount) >= CARD_TOP_UP_MIN_USD)
    .map((plan) => ({
      id: plan.id,
      priceId: plan.price_id,
      amountUsd: Number(plan.amount),
      interval: plan.interval || "month",
    }))
    .sort((a, b) => a.amountUsd - b.amountUsd);
}

/** A Stripe status that means the last charge on the card did not go through. */
export function autoTopUpFailed(status: string | undefined): boolean {
  return status === "past_due" || status === "unpaid" || status === "incomplete";
}

export const START_FAILED = "Could not open Stripe for the monthly top up. Try again.";
export const PORTAL_FAILED = "Could not open your Stripe billing page. Try again.";

/**
 * The two Stripe pages the desktop opens in the browser: a checkout that
 * starts a monthly top up, and the billing portal, where the card is changed
 * and the monthly top up is changed or turned off.
 *
 * Rust checks each link is Stripe's before it is handed over
 * (`payment_link.rs`); a refused one carries Rust's own sentence, which is
 * what is shown. Stripe sends the browser back to Drive web's Billing page,
 * since the desktop cannot receive a redirect; the app reads again when its
 * window comes back to the front.
 */
export function useStripePages() {
  const { polkadotAddress } = useWalletAuth();
  const [isStarting, setStarting] = useState(false);
  const [isOpeningPortal, setOpeningPortal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (option: ReloadOption): Promise<boolean> => {
    if (!polkadotAddress || isStarting) return false;
    setError(null);
    setStarting(true);
    try {
      const out = await invoke<{ checkout_url?: string }>("create_subscription", {
        accountId: polkadotAddress,
        priceId: option.priceId,
        successUrl: DRIVE_BILLING_URL,
        cancelUrl: DRIVE_BILLING_URL,
      });
      if (!out?.checkout_url) throw new Error("no checkout link");
      await openUrl(out.checkout_url);
      return true;
    } catch (e) {
      setError(userFacingErrorOr(e, START_FAILED));
      return false;
    } finally {
      setStarting(false);
    }
  };

  const manage = async (): Promise<boolean> => {
    if (!polkadotAddress || isOpeningPortal) return false;
    setError(null);
    setOpeningPortal(true);
    try {
      const out = await invoke<{ portal_url?: string }>("get_customer_portal_url", {
        accountId: polkadotAddress,
        returnUrl: DRIVE_BILLING_URL,
      });
      if (!out?.portal_url) throw new Error("no portal link");
      await openUrl(out.portal_url);
      return true;
    } catch (e) {
      setError(userFacingErrorOr(e, PORTAL_FAILED));
      return false;
    } finally {
      setOpeningPortal(false);
    }
  };

  return { start, manage, isStarting, isOpeningPortal, error, clearError: () => setError(null) };
}
