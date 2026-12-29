import { act, render } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { describe, expect, it } from "vitest";

import MainColumn, { CONTENT_LEFT_VAR } from "../MainColumn";
import { RAIL_WIDTH_CSS, SIDEBAR_WIDTH_CSS } from "../sidebarWidth";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { routeSidebarAtom } from "../routeSidebar";

const contentLeft = () => document.documentElement.style.getPropertyValue(CONTENT_LEFT_VAR);

// The toasts portal onto <body> and centre on the content column through
// this variable (globals.css), so it must follow the sidebar's width.
describe("the main column's left edge for toasts", () => {
  it("follows the sidebar, stays full on Settings, and goes with the shell", () => {
    const store = createStore();
    const { unmount } = render(
      <Provider store={store}>
        <MainColumn>page</MainColumn>
      </Provider>,
    );
    expect(contentLeft()).toBe(SIDEBAR_WIDTH_CSS);

    act(() => store.set(sidebarCollapsedAtom, true));
    expect(contentLeft()).toBe(RAIL_WIDTH_CSS);

    // Settings never collapses, whatever the stored choice is.
    act(() => store.set(routeSidebarAtom, "settings"));
    expect(contentLeft()).toBe(SIDEBAR_WIDTH_CSS);

    unmount();
    expect(contentLeft()).toBe("");
  });
});
