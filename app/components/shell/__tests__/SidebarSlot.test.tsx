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
