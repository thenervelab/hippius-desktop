import React, { memo, useMemo } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface ActionItem {
  icon: React.ReactNode;
  itemTitle: React.ReactNode;
  onItemClick?: (e?: React.MouseEvent) => void;
  isLink?: boolean;
  href?: string;
  isVisible?: boolean;
  className?: string;
  variant?: "default" | "destructive";
  disabled?: boolean;
  tooltip?: string;
  /**
   * Draw a divider above this item: it starts a new group. Set by
   * `menuGroups`; ignored on the first item shown.
   */
  separatorBefore?: boolean;
}

/** The divider between two groups of a menu: a line, never a stop for the keyboard. */
export const MENU_SEPARATOR_CLASS = "-mx-1.5 my-1.5 h-px bg-grey-80 dark:bg-black-300";

/**
 * One menu from short groups, in order, with a divider between each pair of
 * groups that have something in them. An empty group leaves no divider.
 */
export function menuGroups(...groups: ActionItem[][]): ActionItem[] {
  const out: ActionItem[] = [];
  for (const group of groups) {
    if (group.length === 0) continue;
    group.forEach((item, i) => {
      out.push(i === 0 && out.length > 0 ? { ...item, separatorBefore: true } : item);
    });
  }
  return out;
}

/**
 * The items a menu shows: hidden ones dropped, and a group's divider moved
 * onto its first item still shown, so hiding a group's first item never
 * merges it into the group above.
 */
export function visibleMenuItems(items: ActionItem[]): ActionItem[] {
  const out: ActionItem[] = [];
  let divider = false;
  for (const item of items) {
    divider = divider || Boolean(item.separatorBefore);
    if (item.isVisible === false) continue;
    out.push({ ...item, separatorBefore: divider && out.length > 0 });
    divider = false;
  }
  return out;
}

interface TableActionMenuProps {
  dropdownTitle: string;
  items: ActionItem[];
  children: React.ReactNode;
  dropDownMenuTriggerClass?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
}

// Use memo to prevent unnecessary re-renders
const TableActionMenu = memo(function TableActionMenu({
  dropdownTitle,
  items,
  children,
  dropDownMenuTriggerClass,
  open,
  onOpenChange,
  disabled = false,
}: TableActionMenuProps) {
  // Memoize the filtered items to prevent recreating the array on each render
  const filteredItems = useMemo(() => visibleMenuItems(items), [items]);

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        className={dropDownMenuTriggerClass}
        asChild
        disabled={disabled}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="rounded-lg overflow-hidden p-1.5 min-w-[12.5rem]
         bg-white dark:bg-black-500
         border border-grey-80 dark:border-black-300
         shadow-[0px_12px_32px_8px_rgba(51,51,51,0.1)] dark:shadow-[0px_12px_32px_8px_rgba(0,0,0,0.3)]"
      >
        {/* Dropdown title */}
        {dropdownTitle && (
          <div className="text-xs font-medium !text-grey-40 dark:!text-grey-dark-700 px-2 pt-1 pb-2 uppercase tracking-wide">
            {dropdownTitle}
          </div>
        )}

        {/* Menu items */}
        {filteredItems.map((item, index) => {
          // Disabled items keep the active variant's text/icon color so they
          // remain legible (just dimmed via opacity), and lose only the
          // interactive affordances — hover, cursor, pointer events.
          const variantTextClass =
            item.variant === "destructive"
              ? "!text-error-60 dark:!text-error-70"
              : "!text-[#52525C] dark:!text-grey-dark-200";
          const variantHoverClass =
            item.variant === "destructive"
              ? "hover:!text-error-70 hover:bg-error-100/40 dark:hover:!text-error-60 dark:hover:bg-error-70/10"
              : "hover:!text-grey-10 hover:bg-grey-90 dark:hover:!text-grey-light-100 dark:hover:bg-white/5";

          const defaultClassName = cn(
            "flex items-center gap-2.5 px-1.5 py-1.5 rounded-md",
            variantTextClass,
            item.disabled
              ? "opacity-50 cursor-not-allowed pointer-events-none"
              : cn("cursor-pointer", variantHoverClass)
          );

          const itemContent = (
            <>
              {item.icon}
              <span className="font-geist text-[14px] font-medium leading-4 tracking-[-0.4px] line-clamp-1 flex-[1_0_0] overflow-hidden text-ellipsis">
                {item.itemTitle}
              </span>
            </>
          );

          // Radix's separator is role="separator" and never focused, so the
          // arrow keys move from the last item of one group to the first of
          // the next.
          const separator = item.separatorBefore ? (
            <DropdownMenuSeparator className={MENU_SEPARATOR_CLASS} />
          ) : null;

          if (item.isLink && item.href) {
            return (
              <React.Fragment key={index}>
                {separator}
                <Link href={item.href}>
                  <DropdownMenuItem
                    className={cn(defaultClassName, item.className)}
                  >
                    {itemContent}
                  </DropdownMenuItem>
                </Link>
              </React.Fragment>
            );
          }

          return (
            <React.Fragment key={index}>
            {separator}
            <DropdownMenuItem
              onClick={(e) => {
                if (item.disabled) {
                  e.preventDefault();
                  e.stopPropagation();
                  // Force close the menu for disabled items
                  onOpenChange?.(false);
                  return false;
                }
                // Choosing a menu item is never also a click on whatever
                // the menu sits inside.
                //
                // The menu content is portalled, but React bubbles
                // synthetic events through the REACT tree rather than the
                // DOM one — so without this the click reached the row
                // that owns the trigger. On the folder list that row
                // opens the drive, so every action appeared to "just open
                // the folder": Pause ran, and the navigation immediately
                // replaced the dialog it had opened.
                e.stopPropagation();
                item.onItemClick?.(e);
              }}
              onMouseDown={(e) => {
                if (item.disabled) {
                  e.preventDefault();
                  e.stopPropagation();
                  return false;
                }
              }}
              className={cn(defaultClassName, item.className)}
              disabled={item.disabled}
              title={item.tooltip}
            >
              {itemContent}
            </DropdownMenuItem>
            </React.Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

export default TableActionMenu;
