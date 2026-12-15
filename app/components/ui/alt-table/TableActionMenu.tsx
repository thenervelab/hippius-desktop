import React, { memo, useMemo } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MENU_GROUP_LABEL_CLASS,
  MENU_ITEM_DESTRUCTIVE_CLASS,
} from "@/components/ui/dropdown-menu";
import { nestFileMenu } from "@/app/components/page-sections/drive/fileMenuNesting";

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
  /**
   * Makes this item a submenu: it opens these items beside the menu and has
   * no action of its own. Built by `nestFileMenu`.
   */
  children?: ActionItem[];
}

/** The divider between two groups of a menu: a line, never a stop for the keyboard. */
export const MENU_SEPARATOR_CLASS = "-mx-1.5 my-1.5 h-px bg-drive-border";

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

/**
 * One row of the menu. Disabled items keep their normal colours (dimmed by
 * the primitive) and lose only the interactive affordances.
 */
function renderItem(item: ActionItem, onOpenChange?: (open: boolean) => void) {
  const itemContent = (
    <>
      {item.icon}
      <span className="line-clamp-1 flex-1 truncate">{item.itemTitle}</span>
    </>
  );
  const className = cn(
    item.variant === "destructive" && MENU_ITEM_DESTRUCTIVE_CLASS,
    item.disabled && "pointer-events-none cursor-not-allowed opacity-50",
    item.className,
  );

  if (item.isLink && item.href) {
    return (
      <Link href={item.href}>
        <DropdownMenuItem className={className}>{itemContent}</DropdownMenuItem>
      </Link>
    );
  }

  return (
    <DropdownMenuItem
      onClick={(e) => {
        if (item.disabled) {
          e.preventDefault();
          e.stopPropagation();
          // Force close the menu for disabled items
          onOpenChange?.(false);
          return false;
        }
        // Choosing a menu item is never also a click on whatever the menu
        // sits inside.
        //
        // The menu content is portalled, but React bubbles synthetic events
        // through the REACT tree rather than the DOM one, so without this
        // the click reached the row that owns the trigger. On the folder
        // list that row opens the drive, so every action appeared to "just
        // open the folder": Pause ran, and the navigation immediately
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
      className={className}
      disabled={item.disabled}
      title={item.tooltip}
    >
      {itemContent}
    </DropdownMenuItem>
  );
}

interface TableActionMenuProps {
  dropdownTitle: string;
  items: ActionItem[];
  children: React.ReactNode;
  dropDownMenuTriggerClass?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  /**
   * A file or folder row's menu: regrouped into the design's order, with
   * Share and Save as submenus (`nestFileMenu`). Every item stays in it.
   */
  fileMenu?: boolean;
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
  fileMenu = false,
}: TableActionMenuProps) {
  // Memoize the filtered items to prevent recreating the array on each render
  const filteredItems = useMemo(() => {
    const visible = visibleMenuItems(items);
    return fileMenu ? nestFileMenu(visible) : visible;
  }, [items, fileMenu]);

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger
        className={dropDownMenuTriggerClass}
        asChild
        disabled={disabled}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {/* Dropdown title */}
        {dropdownTitle && (
          <div className={cn(MENU_GROUP_LABEL_CLASS, "pt-1")}>{dropdownTitle}</div>
        )}

        {/* Menu items */}
        {filteredItems.map((item, index) => {
          // Radix's separator is role="separator" and never focused, so the
          // arrow keys move from the last item of one group to the first of
          // the next.
          const separator = item.separatorBefore ? (
            <DropdownMenuSeparator className={MENU_SEPARATOR_CLASS} />
          ) : null;

          if (item.children && item.children.length > 0) {
            return (
              <React.Fragment key={index}>
                {separator}
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger
                    disabled={item.disabled}
                    className={cn(item.className)}
                  >
                    {item.icon}
                    <span className="line-clamp-1 flex-1 truncate">{item.itemTitle}</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {item.children.map((child, childIndex) => (
                      <React.Fragment key={childIndex}>
                        {renderItem(child, onOpenChange)}
                      </React.Fragment>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </React.Fragment>
            );
          }

          return (
            <React.Fragment key={index}>
              {separator}
              {renderItem(item, onOpenChange)}
            </React.Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

export default TableActionMenu;
