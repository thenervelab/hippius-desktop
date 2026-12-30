// @vitest-environment jsdom
import type React from "react";
import { describe, expect, it, vi } from "vitest";
import { render as rtlRender, screen, fireEvent } from "@testing-library/react";
import * as Menubar from "@radix-ui/react-menubar";

import NotificationMenuHeader from "../notifications-menu/NotificationMenuHeader";

// The head's actions are menu items, so it is drawn inside an open menu.
function render(ui: React.ReactElement) {
  return rtlRender(
    <Menubar.Root value="n" onValueChange={() => undefined}>
      <Menubar.Menu value="n">
        <Menubar.Trigger>Bell</Menubar.Trigger>
        <Menubar.Portal>
          <Menubar.Content>{ui}</Menubar.Content>
        </Menubar.Portal>
      </Menubar.Menu>
    </Menubar.Root>,
  );
}

const OPTIONS = [
  { value: "All", label: "All" },
  { value: "Files", label: "Drive" },
];

describe("the bell menu's head", () => {
  it("hands Clear all to the menu, which asks before deleting", () => {
    const onClearAll = vi.fn();
    const onMarkAllRead = vi.fn();
    render(
      <NotificationMenuHeader
        activeCategory="All"
        onCategoryChange={() => undefined}
        categoryOptions={OPTIONS}
        onMarkAllRead={onMarkAllRead}
        onClearAll={onClearAll}
      />,
    );
    expect(screen.getByText("Notifications")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear all" }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("menuitem", { name: "Mark all as read" }));
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
  });

  it("turns both actions off when there is nothing to act on", () => {
    render(
      <NotificationMenuHeader
        activeCategory="All"
        onCategoryChange={() => undefined}
        categoryOptions={OPTIONS}
        onMarkAllRead={() => undefined}
        onClearAll={() => undefined}
        bulkActionsDisabled
      />,
    );
    expect(screen.getByRole("menuitem", { name: "Clear all" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Mark all as read" })).toBeDisabled();
  });
});
