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

const REJECTED_SESSION_ERR = {
  kind: "Auth",
  message:
    "Authentication error: The indexer did not accept this session. Please sign out and sign back in.",
};

describe("CreditGraph error handling", () => {
  beforeEach(() => {
    mockUseDriveCreditsChart.mockReset();
  });

  it("surfaces a rejected-session Auth error instead of a confident zero", () => {
    mockUseDriveCreditsChart.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: REJECTED_SESSION_ERR,
      refetch: vi.fn(),
    });

    render(<CreditGraph />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't load drive credits",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The indexer did not accept this session. Please sign out and sign back in.",
    );
    expect(screen.queryByText(/drive credits used/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/no credits data available/i),
    ).not.toBeInTheDocument();
  });

  it("surfaces a generic connection error for non-Auth failures", () => {
    mockUseDriveCreditsChart.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: { kind: "Api", message: "API error (HTTP 502): bad gateway" },
      refetch: vi.fn(),
    });

    render(<CreditGraph />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Check your connection and refresh to try again.",
    );
    expect(screen.queryByText(/drive credits used/i)).not.toBeInTheDocument();
  });
});
