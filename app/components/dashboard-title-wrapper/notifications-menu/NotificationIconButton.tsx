"use client";

import * as React from "react";
import { Icons } from "@/app/components/ui";
import { Button } from "@/components/ui/button";
import cn from "@/app/lib/utils/cn";

type NotificationIconButtonProps = {
  className?: string;
  count: number;
} & React.ButtonHTMLAttributes<HTMLButtonElement>;

/** The bell's name: the badge alone would read as a bare number. */
export function notificationsLabel(count: number): string {
  return count > 0 ? `Notifications, ${count} unread` : "Notifications";
}

/**
 * The top bar's round icon chip: the bell, and the "?" beside it
 * (`top-bar/HelpMenu.tsx`), so the two always match.
 */
export const TOP_BAR_ICON_BUTTON_CLASS = cn(
  "relative inline-flex h-[34px] w-[35px] items-center justify-center rounded-[12px] bg-[rgba(0,0,0,0.08)] p-[10px] text-grey-60 hover:bg-[rgba(0,0,0,0.12)]",
  "dark:bg-white/10 dark:hover:bg-white/15",
  "transition-colors duration-150 active:translate-y-0 active:scale-100",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-50 focus-visible:ring-offset-2",
);

/**
 * The chip while the page it leads to is open (the bell on Notifications,
 * the "?" on Help): the hover fill, held, so the top bar shows where you
 * are on the pages the sidebar does not list.
 */
export const TOP_BAR_ICON_BUTTON_CURRENT_CLASS = "bg-[rgba(0,0,0,0.12)] dark:bg-white/15";

/** The glyph inside that chip: 14px, the bell's grey. */
export const TOP_BAR_ICON_CLASS =
  "size-3.5 text-grey-10 opacity-40 dark:text-grey-light-100 dark:opacity-70";

// forwardRef so a Radix `Trigger asChild` (the notifications Menubar) can clone
// this and merge its menu-item behavior — role, aria, ref, pointer handlers —
// straight onto the single underlying <button>. Without forwarding, the trigger
// needed its own wrapper <button>, which nested two buttons and produced a
// hydration error ("<button> cannot be a descendant of <button>").
const NotificationIconButton = React.forwardRef<
  HTMLButtonElement,
  NotificationIconButtonProps
>(({ className, count, ...props }, ref) => {
  return (
    <Button
      ref={ref}
      type="button"
      variant="ghost"
      size="noStyle"
      aria-label={notificationsLabel(count)}
      className={cn(TOP_BAR_ICON_BUTTON_CLASS, className)}
      {...props}
    >
      <Icons.Notification className={TOP_BAR_ICON_CLASS} />
      {count > 0 && (
        <span
          className={cn(
            // On the button's corner, clear of the bell.
            "absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary-50 px-1 text-[10px] font-medium leading-none tabular-nums text-white ring-2 ring-grey-light-200 dark:ring-black-900",
          )}
          data-testid="notification-unread-count"
        >
          {/* Same "99+" cap as the tray popover badge so the two surfaces
              always read identically for large counts. */}
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Button>
  );
});

NotificationIconButton.displayName = "NotificationIconButton";

export default NotificationIconButton;
