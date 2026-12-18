import { act, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { describe, expect, it } from "vitest";

import TopBarTitle from "../TopBarTitle";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { routeSidebarAtom } from "@/components/shell/routeSidebar";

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
