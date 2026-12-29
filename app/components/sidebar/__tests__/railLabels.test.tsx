import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// The collapsed sidebar is a rail of icons, each with the item's own name under
// it, on at most two lines. There are no tooltips on the items.

const nav = vi.hoisted(() => ({ pathname: "/files" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams("section=sync"),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("react-intersection-observer", () => ({
  InView: ({ children }: { children: (args: { ref: () => void; inView: boolean }) => ReactNode }) =>
    children({ ref: () => {}, inView: true }),
}));
// Each has its own tests and its own IPC; here only the nav list matters.
vi.mock("@/app/components/sidebar/SidebarNewButton", () => ({ default: () => null }));
vi.mock("@/app/components/sidebar/SidebarStorageCard", () => ({ default: () => null }));
vi.mock("@/components/golden-hippo/GoldenHippoProvider", () => ({ useGoldenHippo: () => null }));
vi.mock("@/app/lib/capture/useCaptureAvailability", () => ({ useCaptureAvailability: () => "available" }));
vi.mock("@/app/lib/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/featureFlags")>()),
  REFERRALS_FEATURE_ENABLED: true,
  SCREEN_CAPTURE_ENABLED: true,
}));

import Sidebar from "@/components/sidebar";
import SettingsSidebar from "@/components/sidebar/SettingsSidebar";
import { navSections } from "@/components/sidebar/NavData";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { captureSupportedAtom } from "@/app/lib/capture/captureFlow";
import { chatConfigAtom, chatUnreadCountAtom } from "@/app/lib/global-atoms/chatAtoms";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";

const mainItems = navSections.flatMap((s) => s.items);

function railStore() {
  const store = createStore();
  store.set(sidebarCollapsedAtom, true);
  store.set(captureSupportedAtom, true);
  store.set(chatConfigAtom, { enabled: true } as never);
  store.set(serverCapabilitiesAtom, { drive_trash: true, shares: true } as never);
  return store;
}

describe("the main sidebar on the rail", () => {
  it("shows each page's full name, as the expanded sidebar does", () => {
    render(
      <Provider store={railStore()}>
        <Sidebar />
      </Provider>,
    );
    const shown = mainItems.filter((i) => screen.queryByRole("link", { name: i.label }) || screen.queryByRole("button", { name: i.label }));
    // Every page this build shows, at least Overview to Settings.
    expect(shown.map((i) => i.label)).toEqual(expect.arrayContaining(["Overview", "My Drive", "Storage & Plan", "Settings"]));
    for (const item of shown) {
      const target = screen.queryByRole("link", { name: item.label }) ?? screen.getByRole("button", { name: item.label });
      expect(target).toHaveTextContent(new RegExp(`^${item.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
      // At most two lines, wrapped between words.
      const name = within(target as HTMLElement).getByText(item.label);
      expect(name).toHaveClass("line-clamp-2", "text-balance", "break-normal");
    }
    expect(screen.getByRole("link", { name: "My Drive" })).toHaveAttribute("aria-current", "page");
    // The headings are lines on the rail, not words.
    expect(screen.queryByText("ESSENTIALS")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("rail-divider").length).toBeGreaterThan(1);
  });

  it("has no tooltip on an item, on hover", async () => {
    render(
      <Provider store={railStore()}>
        <Sidebar />
      </Provider>,
    );
    act(() => {
      fireEvent.pointerMove(screen.getByRole("link", { name: "Storage & Plan" }));
    });
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});

// Settings never collapses: a stored rail choice is for the Drive pages only.
describe("the Settings sidebar with a collapsed choice stored", () => {
  it("is the full sidebar: Back, the search field, headed groups and labelled rows", () => {
    const store = railStore();
    render(
      <Provider store={store}>
        <SettingsSidebar />
      </Provider>,
    );
    expect(screen.getByRole("button", { name: "Back" })).toHaveTextContent(/^Back$/);
    expect(screen.getByRole("combobox", { name: "Search settings" })).toBeInTheDocument();
    const list = screen.getByRole("navigation", { name: "Settings" });
    expect(within(list).getByText("GENERAL")).toBeInTheDocument();
    expect(within(list).queryAllByTestId("rail-divider")).toHaveLength(0);
    for (const button of within(list).getAllByRole("button")) {
      expect(within(button).queryByText(/./, { selector: ".line-clamp-2" })).toBeNull();
    }
    expect(within(list).getByRole("button", { name: /Synced folders/ })).toHaveAttribute("aria-current", "page");
    expect(store.get(sidebarCollapsedAtom)).toBe(true);
  });
});

// The Dock badge's count, inside the app too: on the Chat item, open or rail.
describe("the Chat item's unread count", () => {
  it("shows the count on the rail tile and reads it out", () => {
    const store = railStore();
    store.set(chatUnreadCountAtom, 3);
    render(
      <Provider store={store}>
        <Sidebar />
      </Provider>,
    );
    const chat = screen.getByRole("link", { name: /^Chat\s*, 3 unread$/ });
    expect(within(chat).getByTestId("nav-badge")).toHaveTextContent("3");
  });

  it("shows it at the end of the open sidebar's row, capped at 99+", () => {
    const store = railStore();
    store.set(sidebarCollapsedAtom, false);
    store.set(chatUnreadCountAtom, 120);
    render(
      <Provider store={store}>
        <Sidebar />
      </Provider>,
    );
    expect(screen.getByTestId("nav-badge")).toHaveTextContent("99+");
  });

  it("shows nothing at zero", () => {
    render(
      <Provider store={railStore()}>
        <Sidebar />
      </Provider>,
    );
    expect(screen.queryByTestId("nav-badge")).toBeNull();
    expect(screen.getByRole("link", { name: "Chat" })).toBeInTheDocument();
  });
});
