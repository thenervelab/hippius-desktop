import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const overview = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
}));

vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => ({
    data: overview.current,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/app/lib/hooks/api/useDriveSummaries", () => ({
  useFileTypeSummary: () => ({
    data: { images: 3, videos: 1, docs: 0, others: 0, total: 4 },
    isLoading: false,
    isError: false,
  }),
}));

import StorageOverviewCard from "../storage-overview";

const base = {
  source: "free",
  usedPending: false,
  usedBytes: 627_820_000_000,
  usedDisplay: "627.82 GB",
  totalDisplay: "10.00 GB",
  freeDisplay: "0.00 GB",
  plan: null,
};

// An account far over its free allowance reads "617.82 GB over your plan"
// beside the figure. On one fixed row the sentence squeezed the figure onto
// two lines and ran into "of 10.00 GB used".
describe("the storage card over its plan", () => {
  it("lets the row wrap and never breaks the figure", () => {
    overview.current = { ...base, percent: 100, overDisplay: "617.82 GB over your plan" };
    render(<StorageOverviewCard />);
    expect(screen.getByTestId("storage-usage-row")).toHaveClass("flex-wrap");
    expect(screen.getByText("627.82 GB")).toHaveClass("whitespace-nowrap");
  });

  it("sets the over-plan sentence smaller than the figure, on the right", () => {
    overview.current = { ...base, percent: 100, overDisplay: "617.82 GB over your plan" };
    render(<StorageOverviewCard />);
    const aside = screen.getByTestId("storage-usage-aside");
    expect(aside).toHaveTextContent("617.82 GB over your plan");
    expect(aside).toHaveClass("text-body-04", "text-drive-danger", "whitespace-nowrap");
    expect(screen.getByText("627.82 GB")).toHaveClass("text-title");
    expect(aside.parentElement).toHaveClass("ml-auto");
  });

  it("offers one action and nothing else beside the figure", () => {
    overview.current = { ...base, percent: 45, overDisplay: null };
    render(<StorageOverviewCard />);
    const row = screen.getByTestId("storage-usage-row");
    expect(row.querySelectorAll("a, button")).toHaveLength(1);
    expect(row).toHaveTextContent("of 10 GB used");
  });

  it("says nothing beside the figure when within the plan", () => {
    overview.current = { ...base, usedDisplay: "4.50 GB", freeDisplay: "5.50 GB", percent: 45, overDisplay: null };
    render(<StorageOverviewCard />);
    expect(screen.queryByTestId("storage-usage-aside")).toBeNull();
    // What is left is what the grey bars are, and what they are called.
    expect(screen.getByRole("group", { name: /5\.50 GB free/ })).toBeInTheDocument();
  });
});
