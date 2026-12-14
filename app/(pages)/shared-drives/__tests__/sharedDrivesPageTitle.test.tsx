import { render } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";

const url = vi.hoisted(() => ({ params: {} as Record<string, string> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({ getParam: (key: string) => url.params[key] ?? null }),
}));
vi.mock("@/app/lib/drive/useOsDropTarget", () => ({ useOsDropTarget: () => undefined }));
// The list, an open drive and the header have their own tests (and their own
// IPC); which page names itself in the top bar is what matters here.
vi.mock("@/components/page-sections/shared-drives/SharedDrivesView", () => ({ default: () => null }));
vi.mock("@/components/page-sections/shared-drives/SharedDriveOpenView", () => ({ default: () => null }));
vi.mock("@/components/ui/page-header", () => ({ default: () => null }));

import SharedDrivesPage from "../page";

function renderPage(params: Record<string, string>) {
  url.params = params;
  const store = createStore();
  render(
    <Provider store={store}>
      <SharedDrivesPage />
    </Provider>,
  );
  return store;
}

beforeEach(() => {
  url.params = {};
});

// The top bar names the page, as on every other page. Shared Drives never
// set it, so the bar kept the default "Welcome to Hippius Drive".
describe("the Shared Drives page's top bar", () => {
  it("names the page on the list", () => {
    const store = renderPage({});
    expect(store.get(dashboardPageHeaderAtom).mainText).toBe("Shared Drives");
  });

  // An open drive is still this page: the trail and Back lead to the list.
  it("still names the page with a drive open", () => {
    const store = renderPage({ openLabel: "team-drive" });
    expect(store.get(dashboardPageHeaderAtom).mainText).toBe("Shared Drives");
  });
});
