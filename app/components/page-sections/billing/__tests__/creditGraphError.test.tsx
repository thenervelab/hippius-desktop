import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

const mockUseDriveCreditsChart = vi.fn();

vi.mock("@/app/lib/hooks/api/useDriveCreditsChart", () => ({
  useDriveCreditsChart: (...args: unknown[]) => mockUseDriveCreditsChart(...args),
}));

vi.mock(
  "@/components/page-sections/home/available-credits/AvailableCreditsChart",
  () => ({
    default: () => <div data-testid="available-credits-chart" />,
  }),
);

import CreditGraph from "../CreditGraph";

const SESSION_REJECTED = {
  kind: "SessionRejected",
  message: "Your session has expired. Sign in again to load this.",
};

const failWith = (error: unknown) =>
  mockUseDriveCreditsChart.mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
    error,
    refetch: vi.fn(),
  });

describe("CreditGraph error handling", () => {
  beforeEach(() => {
    mockUseDriveCreditsChart.mockReset();
  });

  it("surfaces a rejected session instead of a confident zero", () => {
    failWith(SESSION_REJECTED);

    render(<CreditGraph />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load drive credits",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(SESSION_REJECTED.message);
    expect(screen.queryByText(/drive credits used/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/no credits data available/i),
    ).not.toBeInTheDocument();
  });

  it("shows the generic sentence for any other failure", () => {
    failWith({ kind: "Api", message: "API error (HTTP 502): bad gateway" });

    render(<CreditGraph />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load this right now. Try again later.",
    );
    expect(screen.queryByText(/drive credits used/i)).not.toBeInTheDocument();
  });

  // Mid account switch the command briefly answers "No active account set";
  // that must not flash an error card or a zero.
  it("keeps the neutral loading state through a boot-gap rejection", () => {
    failWith({ kind: "Auth", message: "Authentication error: No active account set" });

    render(<CreditGraph />);

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/drive credits used/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/no credits data available/i),
    ).not.toBeInTheDocument();
  });
});
