import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

const { openUrlMock } = vi.hoisted(() => ({ openUrlMock: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: openUrlMock }));

import TopBarTitle from "../TopBarTitle";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { routeSidebarAtom } from "@/components/shell/routeSidebar";
import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";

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
