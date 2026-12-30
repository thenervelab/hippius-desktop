// @vitest-environment jsdom
// Where the gift's way in shows in the app: the sidebar's gift card above the
// sidebar footer while the sidebar is open, the banner at the top of every
// signed-in page otherwise, and the bell's item with its unread count.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import * as Menubar from "@radix-ui/react-menubar";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { GoldenHippoContextValue } from "../GoldenHippoProvider";
import { entryView } from "@/lib/golden-hippo/card-view";
import { giftBellItem } from "@/lib/golden-hippo/bell";
import { mockState } from "@/lib/golden-hippo/mock";

const hippo = vi.hoisted(() => ({ value: null as GoldenHippoContextValue | null }));
const nav = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("../GoldenHippoProvider", () => ({ useGoldenHippo: () => hippo.value }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("react-intersection-observer", () => ({
  InView: ({ children }: { children: (args: { ref: () => void; inView: boolean }) => ReactNode }) =>
    children({ ref: () => {}, inView: true }),
}));
// The sidebar's own parts have their own tests and their own IPC.
vi.mock("@/app/components/sidebar/SidebarFooter", () => ({ default: () => <div data-testid="sidebar-footer" /> }));
vi.mock("@/app/components/sidebar/NavItem", () => ({ default: () => null }));
// The sidebar's "+ New" and storage card have their own tests (and need the
// wallet and query providers); here they only have to be in their places.
vi.mock("@/app/components/sidebar/SidebarNewButton", () => ({ default: () => <div data-testid="sidebar-new" /> }));
vi.mock("@/app/components/sidebar/SidebarStorageCard", () => ({ default: () => <div data-testid="sidebar-storage" /> }));
vi.mock("@/app/lib/capture/useCaptureAvailability", () => ({ useCaptureAvailability: () => "unavailable" }));

import Sidebar from "@/components/sidebar";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import GoldenHippoBellItem from "../GoldenHippoBellItem";

function context(state = mockState("ready"), over: Partial<GoldenHippoContextValue> = {}): GoldenHippoContextValue {
  return {
    entry: entryView(state),
    openDialog: vi.fn(),
    upload: vi.fn(),
    hideEntry: vi.fn(),
    bellItem: giftBellItem(state),
    openFromBell: vi.fn(),
    readBellItem: vi.fn(),
    ...over,
  };
}

function renderSidebar(collapsed: boolean) {
  const store = createStore();
  store.set(sidebarCollapsedAtom, collapsed);
  return render(
    <Provider store={store}>
      <Sidebar />
    </Provider>,
  );
}

beforeEach(() => {
  hippo.value = context();
  nav.pathname = "/";
  // A wide window, so the sidebar does not collapse itself.
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1320 });
});

describe("the sidebar's gift card", () => {
  it("shows above the footer while the sidebar is open", () => {
    renderSidebar(false);
    const card = screen.getByTestId("golden-hippo-sidebar-card");
    expect(card).toHaveAttribute("data-kind", "ready");
    expect(card.compareDocumentPosition(screen.getByTestId("sidebar-storage"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    fireEvent.click(screen.getByRole("button", { name: "Unwrap" }));
    expect(hippo.value?.openDialog).toHaveBeenCalledTimes(1);
  });

  it("is gone on the collapsed rail (the banner takes over)", () => {
    renderSidebar(true);
    expect(screen.queryByTestId("golden-hippo-sidebar-card")).toBeNull();
  });

  it("is gone when the campaign has nothing to say, or outside the provider", () => {
    hippo.value = context(mockState("off"));
    const { unmount } = renderSidebar(false);
    expect(screen.queryByTestId("golden-hippo-sidebar-card")).toBeNull();
    unmount();
    hippo.value = null;
    renderSidebar(false);
    expect(screen.queryByTestId("golden-hippo-sidebar-card")).toBeNull();
  });

  it("starts an upload for an account with nothing in Drive", () => {
    hippo.value = context(mockState("needs-upload"));
    renderSidebar(false);
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(hippo.value?.upload).toHaveBeenCalledTimes(1);
    expect(hippo.value?.openDialog).not.toHaveBeenCalled();
  });
});

describe("the bell's gift item", () => {
  it("is a button that reads it and opens the gift, after the menu closes", async () => {
    const onSelect = vi.fn();
    render(<GoldenHippoBellItem onSelect={onSelect} />);
    const item = screen.getByRole("button", { name: /This week's gift is ready/ });
    expect(item).toHaveAttribute("data-unread", "true");
    act(() => item.click());
    expect(onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(hippo.value?.openFromBell).toHaveBeenCalledTimes(1));
  });

  it("is a bell menu item the keys reach and Enter opens", async () => {
    const onSelect = vi.fn();
    render(
      <Menubar.Root value="n" onValueChange={() => undefined}>
        <Menubar.Menu value="n">
          <Menubar.Trigger>Bell</Menubar.Trigger>
          <Menubar.Portal>
            <Menubar.Content>
              <Menubar.Item asChild>
                <GoldenHippoBellItem onSelect={onSelect} />
              </Menubar.Item>
            </Menubar.Content>
          </Menubar.Portal>
        </Menubar.Menu>
      </Menubar.Root>,
    );
    const item = screen.getByRole("menuitem", { name: /This week's gift is ready/ });
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(hippo.value?.openFromBell).toHaveBeenCalledTimes(1));
  });

  it("shows nothing without a waiting gift", () => {
    hippo.value = context(mockState("standard"));
    render(<GoldenHippoBellItem />);
    expect(screen.queryByTestId("golden-hippo-bell-item")).toBeNull();
  });
});

// The mounts themselves, read from the source: these files pull in the whole
// app shell, so they are pinned the way the repo pins other wiring.
const here = dirname(fileURLToPath(import.meta.url));
const code = (rel: string) =>
  readFileSync(join(here, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("the wiring", () => {
  it("wraps every signed-in page in the provider, with the upload listener, opening by itself", () => {
    const layout = code("../../../(pages)/layout.tsx");
    expect(layout).toMatch(/<GoldenHippoProvider autoOpen>/);
    expect(layout).toContain("<GoldenHippoUploadListener />");
    // Inside the sign-in guard, around the top bar, the sidebar and the pages.
    expect(layout.indexOf("<OnBoardingGuard>")).toBeLessThan(layout.indexOf("<GoldenHippoProvider"));
    expect(layout.indexOf("<GoldenHippoProvider")).toBeLessThan(layout.indexOf("<TopBar />"));
    expect(layout.indexOf("<ResponsiveContent>")).toBeLessThan(layout.indexOf("</GoldenHippoProvider>"));
  });

  it("puts the banner above the pages while the sidebar card is not on screen", () => {
    const content = code("../../../(pages)/ResponsiveContent.tsx");
    expect(content).toMatch(/pageShowsGiftBanner\(collapsed, pathname\) \? \(\s*<GoldenHippoBanner/);
    expect(content.indexOf("<GoldenHippoBanner")).toBeLessThan(content.indexOf("{children}"));
  });

  it("counts the gift item in the bell's badge and lists it under All", () => {
    const menu = code("../../dashboard-title-wrapper/notifications-menu/index.tsx");
    expect(menu).toMatch(/const count = storedUnread \+ giftUnread;/);
    const content = code("../../dashboard-title-wrapper/notifications-menu/NotificationMenuContent.tsx");
    expect(content).toMatch(/giftShown = !!gift\?\.bellItem && activeCategory === "All"/);
    expect(content).toContain("<GoldenHippoBellItem onSelect={onClose} />");
    expect(content).toMatch(/gift\?\.readBellItem\(\);\s*await markAllRead\(\);/);
  });

  it("opens the same Upload File dialog the tray does, behind its gates", () => {
    const host = code("../../tray/TrayUploadDialogHost.tsx");
    expect(host).toMatch(/window\.addEventListener\(OPEN_UPLOAD_DIALOG_EVENT, onRequest\)/);
    expect(host).toMatch(/const onRequest = \(\) => void requestRef\.current\(\);/);
  });

  it("reads the gift again after an upload straight into a browsed drive", () => {
    const remote = code("../../../lib/hooks/useRemoteUploadActions.ts");
    expect(remote.match(/giftAfterRemoteUpload\(label\);/g)).toHaveLength(2);
  });
});
