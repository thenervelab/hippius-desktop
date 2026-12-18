import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// The collapsed sidebar is a rail of icons, each with one short word under
// it. The word has to fit the rail on one line, and the full name stays the
// item's accessible name and tooltip, in both the main and the Settings
// sidebar.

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
import { settingsNavItems } from "@/components/sidebar/settingsNavItems";
import { RAIL_LABELS, RAIL_LABEL_MAX_CHARS } from "@/components/sidebar/RailTile";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { captureSupportedAtom } from "@/app/lib/capture/captureFlow";
import { chatConfigAtom } from "@/app/lib/global-atoms/chatAtoms";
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

describe("the rail's short labels", () => {
  const lists = [
    ["main sidebar", mainItems],
    ["Settings sidebar", settingsNavItems],
  ] as const;

  it.each(lists)("gives every item of the %s a word that fits on one line", (_, items) => {
    for (const item of items) {
      expect(item.railLabel, item.label).toMatch(/^\S+$/);
      expect(item.railLabel.length, item.railLabel).toBeLessThanOrEqual(RAIL_LABEL_MAX_CHARS);
    }
  });

  it.each(lists)("never gives two items of the %s the same word", (_, items) => {
    const words = items.map((i) => i.railLabel.toLowerCase());
    expect(new Set(words).size).toBe(words.length);
  });

  it("holds the rail's own tiles to the same bound", () => {
    for (const word of Object.values(RAIL_LABELS)) {
      expect(word).toMatch(/^\S+$/);
      expect(word.length).toBeLessThanOrEqual(RAIL_LABEL_MAX_CHARS);
    }
  });

  it("keeps the names that are short already", () => {
    for (const item of [...mainItems, ...settingsNavItems]) {
      if (item.label.length <= RAIL_LABEL_MAX_CHARS && !/\s/.test(item.label) && item.label !== "Overview") {
        expect(item.railLabel).toBe(item.label);
      }
    }
  });
});

describe("the main sidebar on the rail", () => {
  it("shows each page's word and names it in full", () => {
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
      expect(target).toHaveTextContent(new RegExp(`^${item.railLabel}$`));
    }
    expect(screen.getByRole("link", { name: "My Drive" })).toHaveAttribute("aria-current", "page");
    // The headings are lines on the rail, not words.
    expect(screen.queryByText("ESSENTIALS")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("rail-divider").length).toBeGreaterThan(1);
  });

  it("shows the full name beside a tile on hover", async () => {
    render(
      <Provider store={railStore()}>
        <Sidebar />
      </Provider>,
    );
    act(() => {
      fireEvent.pointerMove(screen.getByRole("link", { name: "Storage & Plan" }));
    });
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Storage & Plan");
  });
});

describe("the Settings sidebar on the rail", () => {
  it("has Back and Search as tiles, then every section's word, named in full", () => {
    render(
      <Provider store={railStore()}>
        <SettingsSidebar />
      </Provider>,
    );
    expect(screen.getByRole("button", { name: "Back" })).toHaveTextContent(/^Back$/);
    expect(screen.getByRole("button", { name: "Search settings" })).toHaveTextContent(/^Search$/);

    const list = screen.getByRole("navigation", { name: "Settings" });
    const buttons = within(list).getAllByRole("button");
    expect(buttons.length).toBeGreaterThanOrEqual(7);
    for (const button of buttons) {
      const item = settingsNavItems.find((i) => i.label === button.getAttribute("aria-label"));
      expect(item, button.getAttribute("aria-label") ?? "").toBeDefined();
      expect(button).toHaveTextContent(new RegExp(`^${item!.railLabel}$`));
    }
    expect(within(list).getByRole("button", { name: "Synced folders" })).toHaveAttribute("aria-current", "page");
    expect(within(list).queryByText("GENERAL")).not.toBeInTheDocument();
  });

  it("opens the sidebar onto the search field from the Search tile", () => {
    const store = railStore();
    render(
      <Provider store={store}>
        <SettingsSidebar />
      </Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search settings" }));
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
    expect(screen.getByRole("combobox", { name: "Search settings" })).toHaveFocus();
  });
});
