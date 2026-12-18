import type React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createStore, Provider } from "jotai";
import { act, fireEvent, render as renderUi, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { StorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { overviewFixture } from "./storageOverviewFixture";

// The sidebar's storage card renders Rust's decision (`get_storage_overview`):
// used and total as Rust formatted them, the plan, and the one link Rust says
// the account needs. It never formats bytes or picks an offer itself.

const query = vi.hoisted(() => ({
  data: undefined as StorageOverview | undefined,
  isLoading: false,
  isError: false,
}));
vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => query,
}));

import SidebarStorageCard, { SHORT_WINDOW_HEIGHT } from "../SidebarStorageCard";

// A store per test: the fold is kept in one shared atom.
const render = (ui: React.ReactElement) => renderUi(<Provider store={createStore()}>{ui}</Provider>);

function setWindowHeight(height: number) {
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

beforeEach(() => {
  localStorage.clear();
  setWindowHeight(SHORT_WINDOW_HEIGHT);
  query.data = overviewFixture();
  query.isLoading = false;
  query.isError = false;
});

const card = () => screen.getByRole("region", { name: "Storage" });

describe("SidebarStorageCard", () => {
  it("quotes Rust's used and plan figures and the plan's name", () => {
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).toHaveTextContent("2.4 GB of 10 GB used");
    expect(card()).toHaveTextContent("Plus plan");
    expect(screen.getByRole("link", { name: /Manage plan/ })).toHaveAttribute("href", "/billing");
  });

  it("keeps the figures on one line, whole numbers without zeros", () => {
    query.data = overviewFixture({ source: "free", plan: null, usedDisplay: "321.53 GB", totalDisplay: "500.00 GB" });
    const { unmount } = render(<SidebarStorageCard collapsed={false} />);
    const line = screen.getByText("321.53 GB of 500 GB used");
    expect(line).toHaveClass("whitespace-nowrap", "text-[15px]");
    unmount();

    query.data = overviewFixture({ source: "free", plan: null, usedDisplay: "2.40 GB", totalDisplay: "10.00 GB" });
    render(<SidebarStorageCard collapsed={false} />);
    expect(screen.getByText("2.4 GB of 10 GB used")).toHaveClass("text-[18px]");
  });

  it("says only what is stored when there is no plan to hold it", () => {
    query.data = overviewFixture({ source: "none", plan: null, totalDisplay: "0 B" });
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).toHaveTextContent("2.4 GB used");
    expect(card()).not.toHaveTextContent("of 0 B");
  });

  it("says Free plan and the free allowance on the free tier", () => {
    query.data = overviewFixture({ source: "free", plan: null, totalDisplay: "5 GB" });
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).toHaveTextContent("2.4 GB of 5 GB used");
    expect(card()).toHaveTextContent("Free plan");
  });

  it("offers Upgrade plan only when Rust says upgrade", () => {
    query.data = overviewFixture({ planAction: "upgrade" });
    render(<SidebarStorageCard collapsed={false} />);
    expect(screen.getByRole("link", { name: /Upgrade plan/ })).toBeInTheDocument();
    expect(card()).toHaveTextContent("Upgrade for more space.");
  });

  it("offers Top up when Rust says the balance will not renew the plan", () => {
    query.data = overviewFixture({ planAction: "top-up-credits" });
    render(<SidebarStorageCard collapsed={false} />);
    expect(screen.getByRole("link", { name: /Top up/ })).toBeInTheDocument();
    expect(card()).not.toHaveTextContent("Upgrade");
  });

  it("says Updating instead of a confident 0 B while the indexer catches up", () => {
    query.data = overviewFixture({ usedPending: true, usedBytes: 0, usedDisplay: "0 B" });
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).toHaveTextContent("Updating…");
    expect(card()).not.toHaveTextContent("0 B");
  });

  it("says it could not load rather than showing a figure on an error", () => {
    query.data = undefined;
    query.isError = true;
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).toHaveTextContent("Couldn't load storage");
    expect(card()).not.toHaveTextContent("used");
  });

  it("shows placeholders, not numbers, while the first answer loads", () => {
    query.data = undefined;
    query.isLoading = true;
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).not.toHaveTextContent("used");
    expect(card()).not.toHaveTextContent("plan.");
  });

});

// On the collapsed rail the card is a ring with the percent under it; the
// figures it would show move to its name and tooltip.
describe("SidebarStorageCard on the collapsed rail", () => {
  const meter = () => screen.getByRole("link", { name: /^Storage:/ });

  it("shows the percent and names the figures and the plan", () => {
    render(<SidebarStorageCard collapsed />);
    expect(meter()).toHaveTextContent(/^24%$/);
    expect(meter()).toHaveAccessibleName("Storage: 2.4 GB of 10 GB used. Plus plan");
    expect(meter()).toHaveAttribute("href", "/billing");
    // Not the card: no figures or plan link on the rail.
    expect(screen.queryByRole("link", { name: /Manage plan/ })).not.toBeInTheDocument();
  });

  it("colours a nearly full plan like the plan chip does", () => {
    query.data = overviewFixture({ percent: 96, planAction: "upgrade" });
    render(<SidebarStorageCard collapsed />);
    expect(screen.getByText("96%")).toHaveClass("text-error-50");
  });

  it("says <1% rather than 0% for a drive with a few files", () => {
    query.data = overviewFixture({ percent: 0.2 });
    render(<SidebarStorageCard collapsed />);
    expect(meter()).toHaveTextContent("<1%");
  });

  it("claims no percent it could not read", () => {
    query.data = undefined;
    query.isError = true;
    render(<SidebarStorageCard collapsed />);
    expect(meter()).toHaveTextContent(/^Storage$/);
    expect(meter()).toHaveAccessibleName("Storage: Couldn\u2019t load storage");
  });

  it("claims no percent while the used figure is still being counted", () => {
    query.data = overviewFixture({ usedPending: true });
    render(<SidebarStorageCard collapsed />);
    expect(meter()).toHaveTextContent(/^Storage$/);
    expect(meter()).not.toHaveTextContent("%");
  });
});

// At 1280x800 the whole card pushed Help and Settings out of the sidebar.
describe("SidebarStorageCard folded to one line", () => {
  const fold = () => screen.getByRole("button", { name: /storage details$/ });

  it("starts folded in a short window, with the figures on one line", () => {
    setWindowHeight(SHORT_WINDOW_HEIGHT - 1);
    render(<SidebarStorageCard collapsed={false} />);
    expect(fold()).toHaveAttribute("aria-expanded", "false");
    expect(card()).toHaveTextContent(/^2\.4 GB of 10 GB$/);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("follows the window's height until the person has chosen", () => {
    render(<SidebarStorageCard collapsed={false} />);
    expect(fold()).toHaveAttribute("aria-expanded", "true");
    act(() => setWindowHeight(SHORT_WINDOW_HEIGHT - 1));
    expect(fold()).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(fold());
    expect(fold()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: /Manage plan/ })).toBeInTheDocument();
    act(() => setWindowHeight(SHORT_WINDOW_HEIGHT - 100));
    expect(fold()).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("sidebar-storage-card-collapsed")).toBe("false");
  });

  it("still says it could not load while folded", () => {
    setWindowHeight(SHORT_WINDOW_HEIGHT - 1);
    query.data = undefined;
    query.isError = true;
    render(<SidebarStorageCard collapsed={false} />);
    expect(card()).toHaveTextContent("Couldn\u2019t load storage");
  });
});
