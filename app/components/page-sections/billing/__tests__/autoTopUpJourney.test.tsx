// Auto top up, as the user goes through it from the balance card's switch.
//
// Mounts the REAL dialog with only the IPC boundary, the browser opener and
// the signed-in address stubbed. What `invoke` answers with is the shared
// fixture `fixtures/billingPaymentIpc.json`, which
// `src-tauri/tests/billing_payment_journey.rs` proves is exactly what the real
// Rust commands send for each billing-API answer.
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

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

import AutoTopUpDialog from "../AutoTopUpDialog";
import { PORTAL_FAILED, START_FAILED, reloadOptions } from "../useStripePages";

const plan = (id: string, amount: number) => ({
  id,
  name: `$${amount}`,
  description: "",
  price_id: `price_${id}`,
  currency: "usd",
  amount,
  interval: "month",
  interval_count: 1,
  credits_per_billing: amount,
});
const PLANS = [plan("p50", 50), plan("p25", 25), plan("p3", 3), { ...plan("nop", 100), price_id: "" }];

function subscriptionData(held: null | { amount: number; status?: string; ending?: boolean }) {
  return {
    plans: PLANS,
    recommendation: "",
    isOnHighestPlan: false,
    activeSubscription: held
      ? {
          has_subscription: true,
          subscription: {
            id: "sub_1",
            status: held.status ?? "active",
            plan_name: "$25",
            amount: held.amount,
            currency: "usd",
            interval: "month",
            current_period_start: "2026-12-01T00:00:00Z",
            current_period_end: "2027-01-16T12:00:00Z",
            credits_per_billing: held.amount,
            cancel_at_period_end: !!held.ending,
          },
        }
      : { has_subscription: false, subscription: null },
  };
}

function answers(command: "create_subscription" | "get_customer_portal_url", answer: { ok: unknown } | { err: unknown }) {
  tauri.onInvoke(command, () => {
    if ("err" in answer) throw answer.err;
    return answer.ok;
  });
}

async function open(held: Parameters<typeof subscriptionData>[0]) {
  tauri.onInvoke("get_subscription_data", () => subscriptionData(held));
  tauri.setInvokeFallback(() => null);
  const onClose = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AutoTopUpDialog open onClose={onClose} />
    </QueryClientProvider>,
  );
  // Both reads landed: the summary only shows once the amounts are known.
  await screen.findByText(held ? "Each month" : "Each top up");
  return onClose;
}

beforeEach(() => {
  tauri.reset();
  openUrl.mockReset();
  openUrl.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("the monthly amounts", () => {
  it("offers only what can be bought, cheapest first, never under the card minimum", () => {
    expect(reloadOptions(PLANS).map((o) => o.amountUsd)).toEqual([25, 50]);
  });
});

describe("turning auto top up on", () => {
  it("opens the Stripe checkout Rust returns, for the amount picked, and closes", async () => {
    answers("create_subscription", { ok: ipc.subscribeOk });
    const onClose = await open(null);
    fireEvent.click(screen.getByRole("button", { name: "$50" }));
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(openUrl).toHaveBeenCalledExactlyOnceWith(ipc.subscribeOk.checkout_url));
    expect(tauri.core.invoke).toHaveBeenCalledWith(
      "create_subscription",
      expect.objectContaining({ accountId: "5Account", priceId: "price_p50" }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("opens nothing and says why in Rust's words when the checkout link is refused", async () => {
    answers("create_subscription", { err: ipc.refusedLink });
    const onClose = await open(null);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(ipc.refusedLink.message);
    expect(openUrl).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeEnabled();
  });

  it("says its own sentence for any other failure, never the raw API error", async () => {
    answers("create_subscription", { err: ipc.serverError });
    await open(null);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(START_FAILED);
    expect(screen.queryByText(/API error/)).toBeNull();
    expect(openUrl).not.toHaveBeenCalled();
  });
});

describe("a monthly top up already running", () => {
  it("says what runs, offers only larger amounts, and sends the rest to Stripe", async () => {
    answers("get_customer_portal_url", { ok: ipc.portalOk });
    const onClose = await open({ amount: 25 });
    expect(screen.getByText("$25.00")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "$25" })).toBeNull();
    expect(screen.getByRole("button", { name: "$50" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Manage on Stripe/ }));
    await waitFor(() => expect(openUrl).toHaveBeenCalledExactlyOnceWith(ipc.portalOk.portal_url));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("says a failed card in red and offers Update card", async () => {
    await open({ amount: 25, status: "past_due" });
    expect(screen.getByText("Card failed")).toHaveClass("text-drive-danger");
    expect(screen.getByRole("button", { name: /Update card/ })).toBeInTheDocument();
  });

  it("keeps the dialog and says why in Rust's words when the billing page is refused", async () => {
    answers("get_customer_portal_url", { err: ipc.refusedLink });
    const onClose = await open({ amount: 25 });
    fireEvent.click(screen.getByRole("button", { name: /Manage on Stripe/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(ipc.refusedLink.message);
    expect(openUrl).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says its own sentence when the billing page fails otherwise", async () => {
    answers("get_customer_portal_url", { err: ipc.serverError });
    await open({ amount: 25 });
    fireEvent.click(screen.getByRole("button", { name: /Manage on Stripe/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(PORTAL_FAILED);
  });
});
