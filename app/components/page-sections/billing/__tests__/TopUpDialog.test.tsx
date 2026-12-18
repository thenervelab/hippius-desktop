// The Top up dialog: a card payment started in the app and finished on
// Stripe in the browser, and the crypto rails sent to Drive web.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

import ipc from "./fixtures/billingPaymentIpc.json";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  openUrl: vi.fn(),
  openLinkByKey: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: h.openUrl }));
vi.mock("@/app/lib/utils/links", () => ({ openLinkByKey: h.openLinkByKey }));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));
vi.mock("@/lib/hooks/api/useUserCredits", () => ({
  useUserCredits: () => ({ data: { planck: 1_250n * 10n ** 16n, hip: "12.5" } }),
}));
vi.mock("@/app/lib/hooks/useSubscriptionData", () => ({
  default: () => ({ subscriptionPlans: [], activeSubscription: null, isLoadingPlans: false, isLoadingActive: false }),
}));

import TopUpDialog, { CARD_TOP_UP_FAILED } from "../TopUpDialog";

const onClose = vi.fn();
const openDialog = (initialAmountUsd?: number) =>
  render(<TopUpDialog open onClose={onClose} initialAmountUsd={initialAmountUsd} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  vi.clearAllMocks();
  h.openUrl.mockResolvedValue(undefined);
});

describe("a card top up", () => {
  it("opens the Stripe page Rust returns, for the amount picked, and says what happens next", async () => {
    h.invoke.mockResolvedValue(ipc.subscribeOk);
    openDialog();
    press("$50");
    expect(screen.getByText("$62.50")).toBeInTheDocument();
    press("Pay $50.00");
    await waitFor(() => expect(h.openUrl).toHaveBeenCalledExactlyOnceWith(ipc.subscribeOk.checkout_url));
    expect(h.invoke).toHaveBeenCalledWith("start_card_top_up", {
      accountId: "5Account",
      amount: "50",
      returnTo: expect.stringMatching(/\/billing$/),
    });
    expect(h.toast.success).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("opens on what a plan still needs, never under Stripe's minimum", () => {
    openDialog(3.2);
    expect(screen.getByRole("button", { name: "Pay $10.00" })).toBeEnabled();
  });

  it("will not pay an amount the card rail refuses", () => {
    openDialog();
    press("Custom");
    fireEvent.change(screen.getByLabelText("Amount in dollars"), { target: { value: "5" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Paying by card starts at $10.");
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Amount in dollars"), { target: { value: "20000" } });
    expect(screen.getByRole("button", { name: "Pay" })).toBeDisabled();
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("opens nothing and says why in Rust's words when the payment page is refused", async () => {
    h.invoke.mockRejectedValue(ipc.refusedLink);
    openDialog();
    press("Pay $25.00");
    expect(await screen.findByRole("alert")).toHaveTextContent(ipc.refusedLink.message);
    expect(h.openUrl).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says Rust's sentence for an amount it refused", async () => {
    h.invoke.mockRejectedValue({ kind: "Validation", message: "A card top up is at least $10." });
    openDialog();
    press("Pay $25.00");
    expect(await screen.findByRole("alert")).toHaveTextContent("A card top up is at least $10.");
  });

  it("says its own sentence for any other failure, never the raw API error", async () => {
    h.invoke.mockRejectedValue(ipc.serverError);
    openDialog();
    press("Pay $25.00");
    expect(await screen.findByRole("alert")).toHaveTextContent(CARD_TOP_UP_FAILED);
    expect(screen.queryByText(/API error/)).toBeNull();
  });

  it("sends one payment per press while one is being opened", async () => {
    let resolve: (v: unknown) => void = () => {};
    h.invoke.mockReturnValue(new Promise((r) => (resolve = r)));
    openDialog();
    press("Pay $25.00");
    expect(screen.getByRole("button", { name: /Opening Stripe/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Opening Stripe/ }));
    expect(h.invoke).toHaveBeenCalledTimes(1);
    resolve(ipc.subscribeOk);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe("a crypto top up", () => {
  it("is finished on Drive web, where the wallet connects", () => {
    openDialog();
    fireEvent.click(screen.getByRole("tab", { name: "BTC" }));
    expect(screen.getByText(/Paying with Bitcoin connects your wallet/)).toBeInTheDocument();
    press(/Continue in browser/);
    expect(h.openLinkByKey).toHaveBeenCalledWith("CREDITS");
    expect(h.invoke).not.toHaveBeenCalled();
  });
});
