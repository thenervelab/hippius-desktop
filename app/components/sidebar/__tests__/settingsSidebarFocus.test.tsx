import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/components/dashboard-title-wrapper/ProfileCard", () => ({ default: () => <div data-testid="account" /> }));

import SettingsSidebar from "../SettingsSidebar";

const open = () =>
  render(
    <Provider store={createStore()}>
      <SettingsSidebar />
    </Provider>,
  );

// One test, in this order: the last input is remembered for the whole page.
it("puts the focus on Back only for someone who came by the keyboard", () => {
  const first = open();
  expect(screen.getByRole("button", { name: "Back" })).not.toHaveFocus();
  first.unmount();

  fireEvent.keyDown(document.body, { key: "Enter" });
  const second = open();
  expect(screen.getByRole("button", { name: "Back" })).toHaveFocus();
  // Inside the button: the sidebar clips at its top edge.
  expect(screen.getByRole("button", { name: "Back" })).toHaveClass("focus-visible:ring-inset");
  second.unmount();

  fireEvent.pointerDown(document.body);
  open();
  expect(screen.getByRole("button", { name: "Back" })).not.toHaveFocus();
});
