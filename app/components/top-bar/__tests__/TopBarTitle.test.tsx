import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

const { openUrlMock } = vi.hoisted(() => ({ openUrlMock: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: openUrlMock }));

import TopBarTitle, { isSidebarToggleShortcut } from "../TopBarTitle";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { routeSidebarAtom } from "@/components/shell/routeSidebar";
import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";

function renderTitle() {
  const store = createStore();
  render(
    <Provider store={store}>
      <TopBarTitle />
    </Provider>,
  );
  return store;
}

describe("the top bar's sidebar toggle", () => {
  it("is there on the Drive pages", () => {
    renderTitle();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
  });

  it("is gone in Settings, and the stored choice is untouched", () => {
    const store = renderTitle();
    act(() => store.set(sidebarCollapsedAtom, true));
    act(() => store.set(routeSidebarAtom, "settings"));
    expect(screen.queryByRole("button", { name: /sidebar/i })).toBeNull();
    expect(store.get(sidebarCollapsedAtom)).toBe(true);

    act(() => store.set(routeSidebarAtom, "main"));
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });
});

/** Drive web's place for it: right after the page's name, on every page. */
describe("the info icon beside the page's name", () => {
  const nameThePage = (store: ReturnType<typeof renderTitle>, mainText: string, info?: { text: string; learnMoreUrl?: string }) =>
    act(() => store.set(dashboardPageHeaderAtom, { mainText, info }));

  it("says what the page is, and opens its docs in the browser", async () => {
    const store = renderTitle();
    nameThePage(store, "Shared", PAGE_INFO.sharedDrives);
    act(() => screen.getByRole("button", { name: "About Shared" }).focus());
    const tip = (await screen.findAllByText(new RegExp(PAGE_INFO.sharedDrives.text)))[0];
    fireEvent.click(within(tip.parentElement!).getAllByRole("button", { name: "Learn more" })[0]);
    expect(openUrlMock).toHaveBeenCalledWith("https://docs.hippius.com/use/desktop/shared-drives");
  });

  // The name is the sidebar's toggle; the icon beside it must not be part of it.
  it("does not fold the sidebar", () => {
    const store = renderTitle();
    act(() => store.set(sidebarCollapsedAtom, false));
    nameThePage(store, "My Drive", PAGE_INFO.myDrive);
    fireEvent.click(screen.getByRole("button", { name: "About My Drive" }));
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
    expect(within(screen.getByRole("button", { name: "Collapse sidebar" })).queryByRole("button")).toBeNull();
  });

  it("is there in Settings too, where the name is not a toggle", () => {
    const store = renderTitle();
    act(() => store.set(routeSidebarAtom, "settings"));
    nameThePage(store, "Settings", PAGE_INFO.settings);
    expect(screen.getByRole("button", { name: "About Settings" })).toBeInTheDocument();
  });

  it("is not drawn for a page with nothing to say", () => {
    const store = renderTitle();
    nameThePage(store, "Virtual Machines");
    expect(screen.queryByRole("button", { name: /^About / })).toBeNull();
  });
});

describe("the sidebar toggle's keys and state", () => {
  it("says whether the sidebar is open, and its shortcut", () => {
    const store = renderTitle();
    act(() => store.set(sidebarCollapsedAtom, false));
    const toggle = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle.getAttribute("title")).toMatch(/^Hide sidebar \((\u2318|Ctrl\+)\\\)$/);
    act(() => store.set(sidebarCollapsedAtom, true));
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
  });

  it("folds and opens the sidebar with Cmd or Ctrl and backslash", () => {
    const store = renderTitle();
    act(() => store.set(sidebarCollapsedAtom, false));
    const mac = isMacPlatform();
    fireEvent.keyDown(window, { key: "\\", metaKey: mac, ctrlKey: !mac });
    expect(store.get(sidebarCollapsedAtom)).toBe(true);
    fireEvent.keyDown(window, { key: "\\", metaKey: mac, ctrlKey: !mac });
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
  });

  it("leaves the sidebar alone over an open menu, and in Settings", () => {
    const store = renderTitle();
    act(() => store.set(sidebarCollapsedAtom, false));
    const mac = isMacPlatform();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.appendChild(menu);
    fireEvent.keyDown(window, { key: "\\", metaKey: mac, ctrlKey: !mac });
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
    menu.remove();

    act(() => store.set(routeSidebarAtom, "settings"));
    fireEvent.keyDown(window, { key: "\\", metaKey: mac, ctrlKey: !mac });
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
  });

  it("knows the shortcut per platform", () => {
    expect(isSidebarToggleShortcut({ key: "\\", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe(true);
    expect(isSidebarToggleShortcut({ key: "\\", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, true)).toBe(false);
    expect(isSidebarToggleShortcut({ key: "\\", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }, false)).toBe(true);
    expect(isSidebarToggleShortcut({ key: "\\", metaKey: false, ctrlKey: true, altKey: false, shiftKey: true }, false)).toBe(false);
  });
});
