import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { StorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { overviewFixture } from "@/components/sidebar/__tests__/storageOverviewFixture";

// The top bar's plan chip names the plan and offers the one action Rust
// decided (`planAction`), the same decision as the plan chip on the pages.

const query = vi.hoisted(() => ({
  data: undefined as StorageOverview | undefined,
  isLoading: false,
  isError: false,
}));
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => query,
}));

const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import TopBarPlanChip from "../TopBarPlanChip";

beforeEach(() => {
  nav.pathname = "/";
  query.data = overviewFixture();
  query.isLoading = false;
  query.isError = false;
});

const chip = () => screen.getByTestId("topbar-plan-chip");

describe("TopBarPlanChip", () => {
  it("names a subscribed plan and offers nothing to a healthy account", () => {
    render(<TopBarPlanChip />);
    expect(chip()).toHaveTextContent("Plus");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says Free Plan on the free tier", () => {
    query.data = overviewFixture({ source: "free", plan: null });
    render(<TopBarPlanChip />);
    expect(chip()).toHaveTextContent("Free Plan");
  });

  it("offers Upgrade or Top up exactly as Rust decided", () => {
    query.data = overviewFixture({ planAction: "upgrade" });
    const { unmount } = render(<TopBarPlanChip />);
    expect(screen.getByRole("link", { name: "Upgrade" })).toHaveAttribute("href", "/billing");
    unmount();

    query.data = overviewFixture({ planAction: "top-up-credits" });
    render(<TopBarPlanChip />);
    expect(screen.getByRole("link", { name: "Top up" })).toHaveAttribute("href", "/billing");
  });

  it("offers nothing on Storage & Plan itself, where the button would link to the same page", () => {
    nav.pathname = "/billing";
    query.data = overviewFixture({ planAction: "upgrade" });
    render(<TopBarPlanChip />);
    expect(chip()).toHaveTextContent("Plus");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps the design's width only while it holds a button, and fits the name otherwise", () => {
    query.data = overviewFixture({ planAction: "upgrade" });
    const { unmount } = render(<TopBarPlanChip />);
    expect(chip().className).toContain("min-w-[235px]");
    unmount();

    // A wide pill with nothing on its right reads as an empty field.
    query.data = overviewFixture();
    const healthy = render(<TopBarPlanChip />);
    expect(chip().className).not.toContain("min-w-");
    healthy.unmount();

    nav.pathname = "/billing";
    query.data = overviewFixture({ planAction: "upgrade" });
    render(<TopBarPlanChip />);
    expect(chip().className).not.toContain("min-w-");
  });

  it("says there is no plan when there is none, and nothing when it could not be read", () => {
    query.data = overviewFixture({ source: "none", plan: null });
    const { unmount } = render(<TopBarPlanChip />);
    expect(chip()).toHaveTextContent("No plan");
    unmount();

    query.data = undefined;
    query.isError = true;
    render(<TopBarPlanChip />);
    expect(screen.queryByTestId("topbar-plan-chip")).toBeNull();
  });

  it("shows a placeholder, not a guessed plan, while the first answer loads", () => {
    query.data = undefined;
    query.isLoading = true;
    render(<TopBarPlanChip />);
    expect(screen.getByLabelText("Loading plan")).toBeInTheDocument();
    expect(chip()).not.toHaveTextContent(/plan/i);
  });
});
