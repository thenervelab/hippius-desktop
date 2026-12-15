// Subscribe and Cancel Subscription, as the user goes through them.
//
// Mounts the REAL Subscription Plans screen (its plan query, its Cancel
// dialog, the real toaster) with only the IPC boundary, the browser opener
// and the signed-in address stubbed. What `invoke` answers with is the
// shared fixture `fixtures/billingPaymentIpc.json`, which
// `src-tauri/tests/billing_payment_journey.rs` proves is exactly what the
// real Rust commands send for each billing-API answer.

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";

import ipc from "./fixtures/billingPaymentIpc.json";

const h = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return { tauri: makeTauriMock(), openUrl: vi.fn() };
});
vi.mock("@tauri-apps/api/core", () => h.tauri.core);
vi.mock("@tauri-apps/api/event", () => h.tauri.event);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: h.openUrl }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account" }),
}));
const { tauri, openUrl } = h;

import SubscriptionPlansSection from "../SubscriptionPlansSection";

const PLAN = {
  id: "plan-1",
  name: "Starter",
  description: "Starter plan",
  price_id: "price_1",
  currency: "usd",
  amount: 3,
  interval: "month",
  interval_count: 1,
  credits_per_billing: 3,
};

/** `get_subscription_data` as Rust shapes it, subscribed to `PLAN` or not. */
function subscriptionData(subscribed: boolean) {
  return {
    plans: [PLAN],
    recommendation: "",
    isOnHighestPlan: false,
    activeSubscription: subscribed
      ? {
          has_subscription: true,
          subscription: {
            id: "sub_1",
            status: "active",
            plan_name: PLAN.name,
            amount: 3,
            currency: "usd",
            interval: "month",
            current_period_start: "2026-12-01",
            current_period_end: "2027-01-01",
            credits_per_billing: 3,
            cancel_at_period_end: false,
          },
        }
      : { has_subscription: false, subscription: null },
  };
}

/** Route the payment command to the fixture payload Rust sends. */
function paymentCommandAnswers(
  command: "create_subscription" | "get_customer_portal_url",
  answer: { ok: unknown } | { err: unknown },
) {
  tauri.onInvoke(command, () => {
    if ("err" in answer) throw answer.err;
    return answer.ok;
  });
}

async function openPlansScreen(subscribed: boolean) {
  tauri.onInvoke("get_subscription_data", () => subscriptionData(subscribed));
  tauri.onInvoke("calculate_storage_capacity", () => [
    { storageGb: 100, storageDisplay: "100 GB", usageDescription: "About 25,000 photos" },
  ]);
  // The renewal notice's overview: nothing to warn about.
  tauri.setInvokeFallback(() => null);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Toaster />
      <SubscriptionPlansSection />
    </QueryClientProvider>,
  );
  await screen.findByText("Starter");
}

async function subscribe() {
  await openPlansScreen(false);
  fireEvent.click(await screen.findByRole("button", { name: "Subscribe" }));
}

async function confirmCancel() {
  await openPlansScreen(true);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel Subscription" }));
  fireEvent.click(await screen.findByRole("button", { name: /yes, cancel/i }));
}

beforeEach(() => {
  tauri.reset();
  openUrl.mockReset();
  openUrl.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("Subscribe", () => {
  it("opens the Stripe Checkout page Rust returns", async () => {
    paymentCommandAnswers("create_subscription", { ok: ipc.subscribeOk });
    await subscribe();

    expect(await screen.findByText("Stripe checkout opened in your browser")).toBeInTheDocument();
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(ipc.subscribeOk.checkout_url);
    expect(tauri.core.invoke).toHaveBeenCalledWith(
      "create_subscription",
      expect.objectContaining({ accountId: "5Account", priceId: "price_1" }),
    );
    // Ready to try again: the button is back.
    expect(await screen.findByRole("button", { name: "Subscribe" })).toBeEnabled();
  });

  it("opens nothing and says why when Rust refuses the checkout link", async () => {
    paymentCommandAnswers("create_subscription", { err: ipc.refusedLink });
    await subscribe();

    expect(await screen.findByText(ipc.refusedLink.message)).toBeInTheDocument();
    expect(screen.queryByText("Failed to subscribe to plan. Please try again.")).toBeNull();
    expect(openUrl).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Subscribe" })).toBeEnabled();
  });

  it("shows the screen's own sentence for any other failure, never the raw API error", async () => {
    paymentCommandAnswers("create_subscription", { err: ipc.serverError });
    await subscribe();

    expect(
      await screen.findByText("Failed to subscribe to plan. Please try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
    expect(openUrl).not.toHaveBeenCalled();
  });
});

describe("Cancel Subscription", () => {
  it("opens the Stripe portal Rust returns and closes the dialog", async () => {
    paymentCommandAnswers("get_customer_portal_url", { ok: ipc.portalOk });
    await confirmCancel();

    await waitFor(() =>
      expect(openUrl).toHaveBeenCalledExactlyOnceWith(ipc.portalOk.portal_url),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /yes, cancel/i })).toBeNull(),
    );
  });

  it("opens nothing, keeps the dialog and says why when Rust refuses the portal link", async () => {
    paymentCommandAnswers("get_customer_portal_url", { err: ipc.refusedLink });
    await confirmCancel();

    expect(await screen.findByText(ipc.refusedLink.message)).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /yes, cancel/i })).toBeInTheDocument();
  });

  it("shows the dialog's own sentence for any other failure, never the raw API error", async () => {
    paymentCommandAnswers("get_customer_portal_url", { err: ipc.serverError });
    await confirmCancel();

    expect(
      await screen.findByText("Failed to open subscription management portal"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
    expect(openUrl).not.toHaveBeenCalled();
  });
});

// The follow-up kinds: each reaches both screens in Rust's own sentence when
// it is written for the user, and as the screen's own sentence when not.
const RUST_SENTENCE = [
  ["no page came back", ipc.missingLink],
  ["the session expired", ipc.sessionRejected],
  ["the keychain is locked", ipc.keychainLocked],
] as const;
const SCREEN_SENTENCE = [
  ["the API refused the request (403)", ipc.forbidden],
  ["the server failed (5xx)", ipc.serverError],
] as const;

describe("Subscribe, follow-up failures", () => {
  it.each(RUST_SENTENCE)("says so in Rust's words when %s", async (_why, err) => {
    paymentCommandAnswers("create_subscription", { err });
    await subscribe();

    expect(await screen.findByText(err.message)).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Subscribe" })).toBeEnabled();
  });

  it.each(SCREEN_SENTENCE)("shows its own sentence when %s", async (_why, err) => {
    paymentCommandAnswers("create_subscription", { err });
    await subscribe();

    expect(
      await screen.findByText("Failed to subscribe to plan. Please try again."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
  });
});

describe("Cancel Subscription, follow-up failures", () => {
  it.each(RUST_SENTENCE)("says so in Rust's words when %s", async (_why, err) => {
    paymentCommandAnswers("get_customer_portal_url", { err });
    await confirmCancel();

    expect(await screen.findByText(err.message)).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it.each(SCREEN_SENTENCE)("shows its own sentence when %s", async (_why, err) => {
    paymentCommandAnswers("get_customer_portal_url", { err });
    await confirmCancel();

    expect(
      await screen.findByText("Failed to open subscription management portal"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
  });
});
