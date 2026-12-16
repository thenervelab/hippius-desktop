// The Drive plans card, as the user goes through it: pay a plan by card,
// change plan, cancel.
//
// Mounts the REAL section: its queries and mutations, the plan grid, the
// confirm dialog, the cancel dialog, the flow card and the real toaster.
// Only the IPC boundary, the browser opener, routing, the signed-in address
// and two canvas animations are stubbed. What `invoke` answers with is the
// shared fixture `billing/__tests__/fixtures/billingPaymentIpc.json`, which
// `src-tauri/tests/billing_error_journey.rs` proves is exactly what the real
// Rust commands send for each billing-API answer.

import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";

import ipc from "../../billing/__tests__/fixtures/billingPaymentIpc.json";

const h = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return { tauri: makeTauriMock(), openUrl: vi.fn() };
});
vi.mock("@tauri-apps/api/core", () => h.tauri.core);
vi.mock("@tauri-apps/api/event", () => h.tauri.event);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: h.openUrl }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/billing",
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account" }),
}));
// Canvas animations only; jsdom has no canvas.
vi.mock("@/components/ui/ConfettiCanvas", () => ({ default: () => null }));
vi.mock("@/components/ui/PixelGridLoader", () => ({ default: () => null }));
const { tauri, openUrl } = h;

import DrivePlansSection from "../DrivePlansSection";

const GIB = 1024 ** 3;
const PLANS = [
  { code: "free", name: "Free", storage_bytes: 5 * GIB, price_credits_monthly: 0, price_credits_annual: 0, is_free: true },
  { code: "solo", name: "Starter", storage_bytes: 500 * GIB, price_credits_monthly: 4, price_credits_annual: 3, is_free: false },
  { code: "duo", name: "Plus", storage_bytes: 2048 * GIB, price_credits_monthly: 8, price_credits_annual: 7, is_free: false },
];

/** `get_drive_subscription`, changed by a successful write as the chain would. */
let subscription: Record<string, unknown> = { active: false };

const GENERIC = {
  checkout: "Could not start the card payment",
  change: "The plan could not be changed.",
  cancel: "Could not cancel the subscription",
};

function openPlansCard(current: Record<string, unknown>) {
  subscription = current;
  tauri.onInvoke("get_drive_plans", () => PLANS);
  tauri.onInvoke("get_drive_subscription", () => subscription);
  tauri.onInvoke("get_user_credits", () => ({ planck: (100n * 10n ** 18n).toString(), hip: "100" }));
  tauri.onInvoke("get_drive_checkout_intent", () => ({ status: "pending", plan: "duo" }));
  tauri.setInvokeFallback(() => null);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Toaster />
      <DrivePlansSection />
    </QueryClientProvider>,
  );
}

function answer(command: string, out: { ok: unknown } | { err: unknown }) {
  tauri.onInvoke(command, () => {
    if ("err" in out) throw out.err;
    return out.ok;
  });
}

async function payPlusByCard() {
  openPlansCard({ active: false });
  const buttons = await screen.findAllByRole("button", { name: "Subscribe" });
  // Starter then Plus, in catalogue order.
  fireEvent.click(buttons[1]);
  fireEvent.click(await screen.findByRole("button", { name: "Make Payment" }));
}

async function downgradeToStarter() {
  openPlansCard({ active: true, plan: "duo", plan_name: "Plus", managed_by: "console" });
  fireEvent.click(await screen.findByRole("button", { name: "Downgrade" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
}

async function cancelPlan() {
  openPlansCard({ active: true, plan: "duo", plan_name: "Plus", managed_by: "console" });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel subscription" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel subscription" }));
}

beforeEach(() => {
  tauri.reset();
  openUrl.mockReset();
  openUrl.mockResolvedValue(undefined);
});
afterEach(cleanup);

const RUST_SENTENCE = [
  ["the session expired", ipc.sessionRejected],
  ["the keychain is locked", ipc.keychainLocked],
] as const;
const SCREEN_SENTENCE = [
  ["the API refused the request (403)", ipc.forbidden],
  ["the server failed (5xx)", ipc.serverError],
] as const;

describe("Pay a plan by card", () => {
  it("opens the Stripe page and waits for the payment in the browser", async () => {
    answer("start_drive_card_checkout", { ok: ipc.driveCheckoutOk });
    await payPlusByCard();

    expect(await screen.findByText("Finish your payment in the browser")).toBeInTheDocument();
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(ipc.driveCheckoutOk.checkout_url);
    expect(tauri.core.invoke).toHaveBeenCalledWith(
      "start_drive_card_checkout",
      expect.objectContaining({ accountId: "5Account", plan: "duo" }),
    );
  });

  it("says the payment page couldn't be started when no link came back", async () => {
    answer("start_drive_card_checkout", { err: ipc.missingLink });
    await payPlusByCard();

    expect(await screen.findByText(ipc.missingLink.message)).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it.each(RUST_SENTENCE)("says so in Rust's words when %s", async (_why, err) => {
    answer("start_drive_card_checkout", { err });
    await payPlusByCard();

    expect(await screen.findByText(err.message)).toBeInTheDocument();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it.each(SCREEN_SENTENCE)("shows its own sentence when %s", async (_why, err) => {
    answer("start_drive_card_checkout", { err });
    await payPlusByCard();

    expect(await screen.findByText(GENERIC.checkout)).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
    expect(openUrl).not.toHaveBeenCalled();
  });
});

describe("Change plan", () => {
  it("lands on the new plan once the subscription read agrees", async () => {
    tauri.onInvoke("change_drive_plan", (args) => {
      expect(args).toMatchObject({ accountId: "5Account", plan: "solo" });
      subscription = { active: true, plan: "solo", plan_name: "Starter", managed_by: "console" };
      return ipc.planChangeOk;
    });
    await downgradeToStarter();

    await waitFor(() => expect(tauri.core.invoke).toHaveBeenCalledWith("change_drive_plan", expect.anything()));
    // The section polls the subscription until it shows the new plan, then
    // says so.
    expect(
      await screen.findByText("Starter Plan", undefined, { timeout: 6000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("You\u2019re subscribed to")).toBeInTheDocument();
    expect(screen.queryByText(GENERIC.change)).toBeNull();
  }, 10_000);

  it("shows the billing service's reason when it refuses the change", async () => {
    answer("change_drive_plan", { err: ipc.planRefused });
    await downgradeToStarter();

    expect(await screen.findByText(ipc.planRefused.message)).toBeInTheDocument();
    expect(screen.queryByText(GENERIC.change)).toBeNull();
  });

  it("shows its own sentence when the refusal carries no readable reason", async () => {
    answer("change_drive_plan", { err: ipc.malformedRefusal });
    await downgradeToStarter();

    expect(await screen.findByText(GENERIC.change)).toBeInTheDocument();
    expect(screen.queryByText(/API error|Unknown plan/)).toBeNull();
  });

  it.each(RUST_SENTENCE)("says so in Rust's words when %s", async (_why, err) => {
    answer("change_drive_plan", { err });
    await downgradeToStarter();

    expect(await screen.findByText(err.message)).toBeInTheDocument();
  });

  it.each(SCREEN_SENTENCE)("shows its own sentence when %s", async (_why, err) => {
    answer("change_drive_plan", { err });
    await downgradeToStarter();

    expect(await screen.findByText(GENERIC.change)).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
  });
});

describe("Cancel the plan", () => {
  it("returns to the Free plan once the subscription read agrees", async () => {
    tauri.onInvoke("cancel_drive_subscription", () => {
      subscription = { active: false };
      return null;
    });
    await cancelPlan();

    expect(
      await screen.findByText(
        "Subscription cancelled. You are back on the Free plan.",
        undefined,
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  }, 10_000);

  it("shows the billing service's reason when it refuses", async () => {
    answer("cancel_drive_subscription", { err: ipc.planRefused });
    await cancelPlan();

    expect(await screen.findByText(ipc.planRefused.message)).toBeInTheDocument();
  });

  it.each(RUST_SENTENCE)("says so in Rust's words when %s", async (_why, err) => {
    answer("cancel_drive_subscription", { err });
    await cancelPlan();

    expect(await screen.findByText(err.message)).toBeInTheDocument();
  });

  it.each(SCREEN_SENTENCE)("shows its own sentence when %s", async (_why, err) => {
    answer("cancel_drive_subscription", { err });
    await cancelPlan();

    expect(await screen.findByText(GENERIC.cancel)).toBeInTheDocument();
    expect(screen.queryByText(/API error/)).toBeNull();
  });
});
