import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";

// The cards and the files list have their own tests; only the page's title
// is under test here.
vi.mock("../storage-overview", () => ({ default: () => <div data-testid="storage-card" /> }));
vi.mock("../UploadSources", () => ({ default: () => <div data-testid="upload-sources" /> }));
vi.mock("../NoStoragePlanBanner", () => ({ default: () => null }));
vi.mock("../OverQuotaBanner", () => ({ default: () => null }));
vi.mock("../OverviewFiles", () => ({ default: () => <div data-testid="overview-files" /> }));
vi.mock("../useOverviewRefresh", () => ({ useOverviewRefresh: () => {} }));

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

  // It used to draw "My Drive" again in the page, in large type with a
  // subtitle, which no other page did and which named a different page.
  it("is not drawn again in the page", () => {
    renderOverview();
    const headings = screen.getAllByRole("heading");
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Overview");
    expect(headings[0]).toHaveClass("sr-only");
    expect(screen.queryByText("My Drive")).toBeNull();
    expect(screen.queryByText("Your files, encrypted, always yours.")).toBeNull();
  });
});
