// The Billing balance panel: the figure, its refresh line, and the way to add to it.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";

const creditsMocks = vi.hoisted(() => ({
  useUserCredits: vi.fn(),
}));
vi.mock("@/app/lib/hooks/api/useUserCredits", () => creditsMocks);

vi.mock("@/app/lib/utils/links", () => ({
  openLinkByKey: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import CreditsWidget from "../CreditsWidget";

beforeEach(() => {
  creditsMocks.useUserCredits.mockReturnValue({
    // planck is the source of truth the widget renders from, so it has to
    // agree with `hip` here or the mock describes an account that cannot exist.
    data: { planck: 14037794000000000000n, hip: "14.037794" },
    isLoading: false,
    refetch: vi.fn(),
    dataUpdatedAt: Date.now(),
  });
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

describe("billing widget layout", () => {
  it("says the balance could not be read, with no amount and no date", () => {
    creditsMocks.useUserCredits.mockReturnValue({
      data: undefined,
      isLoading: false,
      refetch: vi.fn(),
      dataUpdatedAt: 0,
    });
    render(<CreditsWidget />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your balance right now.");
    expect(screen.getByTestId("account-balance")).toHaveTextContent("---");
    expect(screen.queryByText(/Last updated/)).toBeNull();
  });

  it("shows the balance as money, when it was read, and Top up", () => {
    render(<CreditsWidget />);

    // Quoted as money, rounded to the cent, not as a six-decimal token amount.
    expect(screen.getByText("$14.04")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /top up/i }),
    ).toBeInTheDocument();

    const card = screen.getByRole("region", { name: "Account Balance" });
    expect(within(card).getByRole("button", { name: "Refresh account balance" })).toBeInTheDocument();
    expect(within(card).getByText(/^Last updated/)).toBeInTheDocument();
  });
});
