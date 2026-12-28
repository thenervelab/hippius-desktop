"use client";

import React from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MENU_ITEM_DESTRUCTIVE_CLASS,
} from "@/components/ui/dropdown-menu";
import type { MenuItem } from "@/components/ui/Menu";
import { cn } from "@/lib/utils";

interface ViewerMoreMenuProps {
  items: MenuItem[];
  /** Stacking layer: the viewer sits on its own high layer, the menu goes above it. */
  layer: number;
  /** The trigger button, rendered as is. */
  children: React.ReactNode;
}

/**
 * The viewer's More menu: the app's menu card, drawn above the viewer's
 * layer. `Menu` cannot be used here, its card sits on the dialog layer
 * and would open behind the full-screen viewer.
 */
const ViewerMoreMenu: React.FC<ViewerMoreMenuProps> = ({ items, layer, children }) => {
  const visible = items.filter((item) => !item.hidden);
  if (visible.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        aria-label="More actions"
        aria-labelledby={undefined}
        style={{ zIndex: layer }}
        className="flex w-[220px] flex-col gap-0.5"
      >
        {visible.map((item, index) => {
          const previous = visible[index - 1];
          const lineBefore =
            index > 0 && (item.separatorBefore || (item.destructive && !previous.destructive));
          const blocked = Boolean(item.disabled);
          return (
            <React.Fragment key={item.key ?? String(index)}>
              {lineBefore ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem
                className={cn(
                  item.destructive && MENU_ITEM_DESTRUCTIVE_CLASS,
                  blocked && "cursor-not-allowed opacity-60",
                )}
                aria-disabled={blocked || undefined}
                title={item.disabledReason}
                onSelect={(event) => {
                  if (blocked) event.preventDefault();
                }}
                onClick={() => {
                  if (!blocked) item.onSelect?.();
                }}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </DropdownMenuItem>
            </React.Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export default ViewerMoreMenu;
