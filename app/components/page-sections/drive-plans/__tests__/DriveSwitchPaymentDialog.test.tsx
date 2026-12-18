// Switch payment, step 1: what the dialog says before anything is sent,
// that Keep and the close button send nothing, and that the one button asks
// Rust to cancel the plan once, never to move renewals in place.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";

type Done = { onSuccess?: (out: unknown) => void; onError?: (err: unknown) => void };
const start = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
vi.mock("@/lib/hooks/api/useDrivePaymentSwitch", () => ({ useStartDrivePaymentSwitch: () => start }));

import DriveSwitchPaymentDialog, { CANCEL_FAILED } from "../DriveSwitchPaymentDialog";

const STARTER: DrivePlan = {
  code: "solo",
  name: "Starter",
  storage_bytes: 2 * 1024 ** 4,
  price_credits_monthly: 4,
  price_credits_annual: 4,
  is_free: false,
};
const END = "2026-12-16T12:00:00Z";
const dollars = (n: number) => BigInt(Math.round(n * 100)) * 10n ** 16n;
const handlers = { onClose: vi.fn(), onStarted: vi.fn() };
const backend: DriveSubscription = { active: true, plan: "solo", billed_by: "backend", period_end: END };
const visa = {
  saved: { id: "pm_1", brand: "visa", last4: "4417", exp: "12/30" },
  next_charge: { date: "Dec 16, 2026", credits: "4", covered_by_balance: false, topup_planned: true },
};

function open(to: "card" | "credits", sub: DriveSubscription, credits: bigint | null = dollars(24.2)) {
  render(<DriveSwitchPaymentDialog open to={to} plan={STARTER} subscription={sub} credits={credits} {...handlers} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  start.isPending = false;
});

describe("card to Account Balance", () => {
  it("lays out Figma's steps with the real plan, card and balance", () => {
    open("credits", { ...backend, funding: "card", card: visa });
    expect(screen.getByRole("dialog", { name: "Pay from Account Balance" })).toHaveTextContent(
      "To pay from Account Balance, you cancel the card subscription first",
    );
    expect(screen.getByText("No more card charges. Starter stays active until Dec 16, 2026.")).toBeInTheDocument();
    expect(screen.getByText("Card · Stripe · Visa •••• 4417")).toBeInTheDocument();
    expect(screen.getByText("$24.20")).toBeInTheDocument();
    expect(screen.getByText("About 6 months of Starter")).toBeInTheDocument();
    expect(
      screen.getByText("Starter stays active until Dec 16, 2026 and does not carry over. On Dec 16, 2026 you can subscribe again with Account Balance."),
    ).toBeInTheDocument();
  });

  it("Keep card and the close button send nothing", () => {
    open("credits", { ...backend, funding: "card" });
    fireEvent.click(screen.getByRole("button", { name: "Keep card" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(handlers.onClose).toHaveBeenCalledTimes(2);
    expect(start.mutate).not.toHaveBeenCalled();
  });

  it("asks Rust to cancel the card subscription, once, and says when it was accepted", () => {
    start.mutate.mockImplementation((_to: string, done: Done) => done.onSuccess?.({}));
    open("credits", { ...backend, funding: "card" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel card subscription (Stripe)" }));
    expect(start.mutate).toHaveBeenCalledTimes(1);
    expect(start.mutate).toHaveBeenCalledWith("credits", expect.anything());
    expect(handlers.onStarted).toHaveBeenCalled();
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it("warns when the balance is short of the plan, before anything is sent", () => {
    open("credits", { ...backend, funding: "card" }, dollars(1.5));
    expect(screen.getByRole("note")).toHaveTextContent("Your balance is $2.50 short of Starter.");
  });
});

describe("Account Balance to card", () => {
  it("says the balance stays and pays only when the card cannot", () => {
    open("card", { ...backend, funding: "credits" });
    expect(screen.getByRole("dialog", { name: "Pay by card" })).toBeInTheDocument();
    expect(screen.getByText(/You finish on Stripe, \$4\.00 a month\./)).toBeInTheDocument();
    expect(screen.getByText(/pays a renewal only if the card can't be charged/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep Account Balance" }));
    expect(start.mutate).not.toHaveBeenCalled();
  });
});

describe("a chain-billed plan", () => {
  it("says the plan ends now and the days left are lost", () => {
    open("credits", { active: true, plan: "solo", funding: "card", subscription_id: 7 });
    expect(screen.getByText("Starter ends as soon as the cancel confirms. The days left in this period are lost.")).toBeInTheDocument();
    expect(screen.getByText(/On this plan a cancel ends Starter now, not at the end of the period/)).toBeInTheDocument();
  });
});

describe("safety", () => {
  it("a cancel under way cannot be sent again or backed out of", () => {
    start.isPending = true;
    open("credits", { ...backend, funding: "card" });
    expect(screen.getByRole("button", { name: /Cancelling/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Keep card" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Cancelling/ }));
    expect(start.mutate).not.toHaveBeenCalled();
  });

  it("says Rust's sentence for a refusal, and its own for anything else, staying open", () => {
    start.mutate.mockImplementationOnce((_to: string, done: Done) =>
      done.onError?.({ kind: "Validation", message: "This plan is already set to end." }),
    );
    open("credits", { ...backend, funding: "card" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel card subscription (Stripe)" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This plan is already set to end.");
    start.mutate.mockImplementationOnce((_to: string, done: Done) =>
      done.onError?.({ kind: "Api", message: "API error (HTTP 502): bad gateway" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel card subscription (Stripe)" }));
    expect(screen.getByRole("alert")).toHaveTextContent(CANCEL_FAILED);
    expect(handlers.onStarted).not.toHaveBeenCalled();
    expect(handlers.onClose).not.toHaveBeenCalled();
  });
});
