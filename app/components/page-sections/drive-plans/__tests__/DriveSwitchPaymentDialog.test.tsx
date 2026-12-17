// Switch payment: one write that moves renewals between the card and the
// balance, with nothing charged, and a missing card said as what to do.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";

type Done = { onSuccess?: (out: unknown) => void; onError?: (err: unknown) => void };
const funding = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({ useSetDriveFunding: () => funding }));

import DriveSwitchPaymentDialog, { SWITCH_FAILED } from "../DriveSwitchPaymentDialog";

const STARTER: DrivePlan = {
  code: "solo",
  name: "Starter",
  storage_bytes: 1024 ** 4,
  price_credits_monthly: 4,
  price_credits_annual: 4,
  is_free: false,
};
const dollars = (n: number) => BigInt(Math.round(n * 100)) * 10n ** 16n;
const handlers = { onClose: vi.fn(), onTopUp: vi.fn(), onAddCard: vi.fn(), onSwitched: vi.fn() };

function open(to: "card" | "credits", sub: Partial<DriveSubscription> = {}, credits: bigint | null = dollars(12)) {
  render(
    <DriveSwitchPaymentDialog
      open
      to={to}
      plan={STARTER}
      subscription={{ active: true, plan: "solo", period_end: "2027-01-16T12:00:00Z", ...sub }}
      credits={credits}
      {...handlers}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("moving renewals to the balance", () => {
  it("says what changes and how long the balance lasts, and sends only the switch", () => {
    funding.mutate.mockImplementation((_to: string, done: Done) => done.onSuccess?.({}));
    open("credits", { funding: "card" });
    expect(screen.getByText(/renews from your Account Balance from Jan 16, 2027 at \$4.00 a month/)).toBeInTheDocument();
    expect(screen.getByText("About 3 months of Starter")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pay from Account Balance" }));
    expect(funding.mutate).toHaveBeenCalledWith("credits", expect.anything());
    expect(handlers.onSwitched).toHaveBeenCalledWith("credits");
    expect(handlers.onClose).toHaveBeenCalled();
  });

  it("warns when the balance will not cover the next renewal, with Top up", () => {
    open("credits", { funding: "card" }, dollars(1.5));
    expect(screen.getByText(/\$2.50 short of the next renewal/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Top up" }));
    expect(handlers.onTopUp).toHaveBeenCalled();
    expect(funding.mutate).not.toHaveBeenCalled();
  });
});

describe("moving renewals to the card", () => {
  it("says Rust's sentence when no card is saved, with Add card, and stays open", () => {
    funding.mutate.mockImplementation((_to: string, done: Done) =>
      done.onError?.({ kind: "Validation", message: "No card is saved for your plan yet. Add one at Stripe, then switch again." }),
    );
    open("card");
    fireEvent.click(screen.getByRole("button", { name: "Pay by card" }));
    expect(screen.getByRole("alert")).toHaveTextContent("No card is saved for your plan yet.");
    fireEvent.click(screen.getByRole("button", { name: "Add card" }));
    expect(handlers.onAddCard).toHaveBeenCalled();
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it("says its own sentence for any other failure, never the raw API error", () => {
    funding.mutate.mockImplementation((_to: string, done: Done) =>
      done.onError?.({ kind: "Api", message: "API error (HTTP 502): bad gateway" }),
    );
    open("card");
    fireEvent.click(screen.getByRole("button", { name: "Pay by card" }));
    expect(screen.getByRole("alert")).toHaveTextContent(SWITCH_FAILED);
    expect(screen.queryByText(/API error/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Add card" })).toBeNull();
  });
});
