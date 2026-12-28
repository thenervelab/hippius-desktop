import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The sidebars have their own tests (and their own IPC); which one the slot
// draws, and when the old one goes, is what matters here.
vi.mock("@/components/sidebar", () => ({
  default: () => <nav data-testid="main-sidebar" />,
}));
vi.mock("@/components/sidebar/SettingsSidebar", () => ({
  default: () => <nav data-testid="settings-sidebar" />,
}));
vi.mock("@/components/sidebar/SidebarFooter", () => ({
  default: ({ collapsed }: { collapsed: boolean }) => <div data-testid="sidebar-footer" data-collapsed={collapsed} />,
}));
vi.mock("@/components/top-bar/TopBarLogoMenu", () => ({
  default: () => <div data-testid="title-band" />,
}));

import SidebarSlot, { SIDEBAR_SWAP_MS } from "../SidebarSlot";
import { RAIL_W, SIDEBAR_W } from "../sidebarWidth";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { routeSidebarAtom, useRouteSidebar, type RouteSidebar } from "../routeSidebar";

function renderSlot() {
  const store = createStore();
  render(
    <Provider store={store}>
      <SidebarSlot />
    </Provider>,
  );
  return store;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the sidebar slot", () => {
  it("draws the title band over the main sidebar by default", () => {
    renderSlot();
    expect(screen.getByTestId("title-band")).toBeInTheDocument();
    expect(screen.getByTestId("main-sidebar")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-sidebar")).toBeNull();
  });

  it("keeps the old sidebar while it fades, hidden from assistive tech, then removes it", () => {
    const store = renderSlot();
    act(() => store.set(routeSidebarAtom, "settings"));

    expect(screen.getByTestId("settings-sidebar")).toBeInTheDocument();
    const leaving = screen.getByTestId("main-sidebar").parentElement;
    expect(leaving).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("settings-sidebar").parentElement).not.toHaveAttribute("aria-hidden");

    act(() => vi.advanceTimersByTime(SIDEBAR_SWAP_MS));
    expect(screen.queryByTestId("main-sidebar")).toBeNull();
    expect(screen.getByTestId("settings-sidebar")).toBeInTheDocument();
  });

  // The account and the version under them do not take part in the swap:
  // one footer, outside both layers, the same element before, during and after.
  it("keeps the account and version in place while the sidebars swap", () => {
    const store = renderSlot();
    const footer = screen.getByTestId("sidebar-footer");
    expect(footer.closest("[aria-hidden]")).toBeNull();
    expect(screen.getByTestId("main-sidebar").parentElement?.contains(footer)).toBe(false);

    act(() => store.set(routeSidebarAtom, "settings"));
    expect(screen.getAllByTestId("sidebar-footer")).toEqual([footer]);
    expect(footer.closest("[aria-hidden]")).toBeNull();

    act(() => vi.advanceTimersByTime(SIDEBAR_SWAP_MS));
    expect(screen.getByTestId("sidebar-footer")).toBe(footer);
    expect(screen.getByTestId("settings-sidebar").parentElement?.contains(footer)).toBe(false);
  });

  it("keeps the same main sidebar when Settings is left again mid-fade", () => {
    const store = renderSlot();
    const before = screen.getByTestId("main-sidebar");
    act(() => store.set(routeSidebarAtom, "settings"));
    act(() => store.set(routeSidebarAtom, "main"));

    // Not remounted: the element that was leaving is the one shown again.
    expect(screen.getByTestId("main-sidebar")).toBe(before);
    expect(before.parentElement).not.toHaveAttribute("aria-hidden");

    act(() => vi.advanceTimersByTime(SIDEBAR_SWAP_MS));
    expect(screen.queryByTestId("settings-sidebar")).toBeNull();
  });
});

// The column slides between the two widths; what is in it is laid out once,
// at the width it is going to, so nothing in it reflows on the way.
describe("collapsing the sidebar", () => {
  it("lays the content out at the rail's width at once, while the column slides", () => {
    // A wide window, so the slot does not collapse itself, and no choice kept
    // from an earlier test.
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1320 });
    localStorage.clear();
    const store = renderSlot();
    const slot = screen.getByTestId("sidebar-slot");
    const content = screen.getByTestId("sidebar-slot-content");
    expect(slot.className).toContain(SIDEBAR_W);
    expect(content.className).toContain(SIDEBAR_W);

    act(() => store.set(sidebarCollapsedAtom, true));
    expect(slot.className).toContain(RAIL_W);
    expect(slot.className).toContain("transition-[width]");
    expect(content.className).toContain(RAIL_W);
    expect(content.className).not.toContain(SIDEBAR_W);
    expect(screen.getByTestId("sidebar-footer")).toHaveAttribute("data-collapsed", "true");
  });

  // Settings never collapses: whatever is stored, it opens full, and the
  // stored choice is kept for the Drive pages.
  it("draws Settings full with a collapsed choice stored, and gives the rail back after", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1320 });
    localStorage.clear();
    const store = renderSlot();
    act(() => store.set(sidebarCollapsedAtom, true));
    const slot = screen.getByTestId("sidebar-slot");
    expect(slot.className).toContain(RAIL_W);

    act(() => store.set(routeSidebarAtom, "settings"));
    expect(slot.className).toContain(SIDEBAR_W);
    expect(slot.className).not.toContain(RAIL_W);
    expect(screen.getByTestId("sidebar-footer")).toHaveAttribute("data-collapsed", "false");
    expect(store.get(sidebarCollapsedAtom)).toBe(true);

    act(() => store.set(routeSidebarAtom, "main"));
    expect(slot.className).toContain(RAIL_W);
    expect(store.get(sidebarCollapsedAtom)).toBe(true);
  });

  it("does not auto-collapse in Settings at a narrow window, and leaves the choice alone", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1320 });
    localStorage.clear();
    const store = renderSlot();
    act(() => store.set(routeSidebarAtom, "settings"));
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 920 });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
    expect(screen.getByTestId("sidebar-slot").className).toContain(SIDEBAR_W);
  });
});

function AsksFor({ sidebar, active }: { sidebar: RouteSidebar; active?: boolean }) {
  useRouteSidebar(sidebar, active);
  return null;
}

describe("useRouteSidebar", () => {
  it("asks for its sidebar while mounted and gives the main one back after", () => {
    const store = createStore();
    const { unmount } = render(
      <Provider store={store}>
        <AsksFor sidebar="settings" />
      </Provider>,
    );
    expect(store.get(routeSidebarAtom)).toBe("settings");
    unmount();
    expect(store.get(routeSidebarAtom)).toBe("main");
  });

  it("asks for nothing while inactive", () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <AsksFor sidebar="settings" active={false} />
      </Provider>,
    );
    expect(store.get(routeSidebarAtom)).toBe("main");
  });
});
