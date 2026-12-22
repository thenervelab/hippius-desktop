import { act, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

const { openUrlMock } = vi.hoisted(() => ({ openUrlMock: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: openUrlMock }));

import TopBarTitle from "../TopBarTitle";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";
import { PAGE_INFO, type PageInfo } from "@/components/dashboard-title-wrapper/pageInfo";

function renderTitle(mainText: string, info?: PageInfo) {
  const store = createStore();
  store.set(sidebarCollapsedAtom, false);
  render(
    <Provider store={store}>
      <TopBarTitle />
    </Provider>,
  );
  act(() => store.set(dashboardPageHeaderAtom, { mainText, info }));
  return store;
}

/** Right after the page's name, on every page. */
describe("the info icon beside the page's name", () => {
  it("says what the page is, and opens its docs in the browser", async () => {
    renderTitle("Shared Drives", PAGE_INFO.sharedDrives);
    act(() => screen.getByRole("button", { name: "About Shared Drives" }).focus());
    const tip = (await screen.findAllByText(new RegExp(PAGE_INFO.sharedDrives.text)))[0];
    fireEvent.click(within(tip.parentElement!).getAllByRole("button", { name: "Learn More" })[0]);
    expect(openUrlMock).toHaveBeenCalledWith("https://docs.hippius.com/use/desktop/shared-drives");
  });

  // The name is the sidebar's toggle; the icon beside it must not be part of it.
  it("does not fold the sidebar", () => {
    const store = renderTitle("My Drive", PAGE_INFO.myDrive);
    fireEvent.click(screen.getByRole("button", { name: "About My Drive" }));
    expect(store.get(sidebarCollapsedAtom)).toBe(false);

    const toggle = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(within(toggle).queryByRole("button")).toBeNull();
    fireEvent.click(toggle);
    expect(store.get(sidebarCollapsedAtom)).toBe(true);
  });

  it("is not drawn for a page with nothing to say", () => {
    renderTitle("Virtual Machines");
    expect(screen.getByText("Virtual Machines")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^About / })).toBeNull();
  });
});
