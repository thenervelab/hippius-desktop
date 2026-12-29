// @vitest-environment jsdom
import type React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as Menubar from "@radix-ui/react-menubar";
import { Bell } from "lucide-react";

vi.mock("@/app/lib/helpers/notificationsDb", () => ({ deleteNotification: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import NotificationMenuHeader from "../notifications-menu/NotificationMenuHeader";
import NotificationMenuItem from "../notifications-menu/NotificationMenuItem";
import NotificationMenuFooter from "../notifications-menu/NotificationMenuFooter";

/** The bell's parts inside an open menu, as the top bar draws them. */
function OpenBell({ onOpenRow, onMarkAllRead }: { onOpenRow: (id: number) => void; onMarkAllRead: () => void }) {
  return (
    <Menubar.Root value="notifications" onValueChange={() => undefined}>
      <Menubar.Menu value="notifications">
        <Menubar.Trigger>Bell</Menubar.Trigger>
        <Menubar.Portal>
          <Menubar.Content>
            <NotificationMenuHeader
              activeCategory="All"
              onCategoryChange={() => undefined}
              categoryOptions={[{ value: "All", label: "All" }]}
              onMarkAllRead={onMarkAllRead}
              onClearAll={() => undefined}
            />
            {[1, 2].map((id) => (
              <NotificationMenuItem
                key={id}
                id={id}
                icon={Bell}
                notificationType="Files"
                notificationText={id === 1 ? "Sync finished" : "Upload failed"}
                notificationDescription={id === 1 ? "214 files are up to date" : "report.pdf"}
                notificationTime="Now"
                unread={id === 2}
                onClick={() => onOpenRow(id)}
              />
            ))}
            <NotificationMenuFooter />
          </Menubar.Content>
        </Menubar.Portal>
      </Menubar.Menu>
    </Menubar.Root>
  );
}

/** The items of the open menu (the menubar's trigger is a menu item too). */
const items = () => within(screen.getByRole("menu")).getAllByRole("menuitem");

describe("the bell's notifications from the keyboard", () => {
  it("lists every notification, the two actions and View more as menu items", () => {
    render(<OpenBell onOpenRow={() => undefined} onMarkAllRead={() => undefined} />);
    const names = items().map((item) => item.textContent);
    expect(names).toEqual([
      "Mark all as read",
      "Clear all",
      "Sync finished214 files are up to dateNow",
      "New: Upload failedreport.pdfNow",
      "View more\u2192",
    ]);
    // No button inside a row: the row itself is what the keys reach.
    expect(screen.queryByRole("button", { name: /Sync finished/ })).toBeNull();
  });

  it("moves between rows with the arrow keys and opens one with Enter", async () => {
    const onOpenRow = vi.fn();
    render(<OpenBell onOpenRow={onOpenRow} onMarkAllRead={() => undefined} />);
    const [, , first, second] = items();
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    await waitFor(() => expect(second).toHaveFocus());
    fireEvent.keyDown(second, { key: "Enter" });
    expect(onOpenRow).toHaveBeenCalledWith(2);
  });

  it("marks all as read from the keyboard", () => {
    const onMarkAllRead = vi.fn();
    render(<OpenBell onOpenRow={() => undefined} onMarkAllRead={onMarkAllRead} />);
    const markAll = within(screen.getByRole("menu")).getByRole("menuitem", { name: "Mark all as read" });
    markAll.focus();
    fireEvent.keyDown(markAll, { key: "Enter" });
    expect(onMarkAllRead).toHaveBeenCalledTimes(1);
  });
});
