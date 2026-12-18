// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import NotificationMenuHeader from "../notifications-menu/NotificationMenuHeader";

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
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));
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
    expect(screen.getByRole("button", { name: "Clear all" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeDisabled();
  });
});
