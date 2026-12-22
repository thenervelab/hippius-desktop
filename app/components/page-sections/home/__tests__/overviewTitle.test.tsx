import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";

// The cards and the recent files have their own tests; only the page's title
// is under test here.
vi.mock("../storage-overview", () => ({ default: () => <div data-testid="storage-card" /> }));
vi.mock("../breakdown/DriveBreakdownCard", () => ({ default: () => <div data-testid="breakdown-card" /> }));
vi.mock("../NoStoragePlanBanner", () => ({ default: () => null }));
vi.mock("../OverQuotaBanner", () => ({ default: () => null }));
vi.mock("@/app/components/page-sections/drive/DriveContainer", () => ({ default: () => <div data-testid="recent-files" /> }));

import Home from "../index";

function renderOverview() {
  const store = createStore();
  render(
    <Provider store={store}>
      <Home />
    </Provider>,
  );
  return store;
}

describe("the Overview's title", () => {
  // The top bar is where every page says what it is.
  it("is in the top bar", () => {
    const store = renderOverview();
    expect(store.get(dashboardPageHeaderAtom).mainText).toBe("Overview");
  });

  // It used to draw "Welcome to Hippius Drive" in the page, in large type
  // with a subtitle, under a bar that already said "Overview".
  it("is not drawn again in the page", () => {
    renderOverview();
    const headings = screen.getAllByRole("heading");
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Overview");
    expect(headings[0]).toHaveClass("sr-only");
    expect(screen.queryByText("Welcome to Hippius Drive")).toBeNull();
    expect(screen.queryByText("Your files, encrypted, always yours.")).toBeNull();
  });
});
