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

/** What a menu draws of `items`; a file's menu is regrouped (`nestFileMenu`). */
export function shownMenuItems(items: ActionItem[], fileMenu: boolean): ActionItem[] {
  const visible = visibleMenuItems(items);
  return fileMenu ? nestFileMenu(visible) : visible;
}

/**
 * One row of the menu. Disabled items keep their normal colours (dimmed by
 * the primitive) and lose only the interactive affordances.
 */
function ActionMenuItem({ item }: { item: ActionItem }) {
  const itemContent = (
    <>
      {item.icon}
      <span className="line-clamp-1 flex-1 truncate">{item.itemTitle}</span>
    </>
  );
  const className = cn(
    item.variant === "destructive" && MENU_ITEM_DESTRUCTIVE_CLASS,
    item.className,
  );

  if (item.isLink && item.href) {
    return (
      <DropdownMenuItem asChild className={className}>
        <Link href={item.href} onClick={(e) => e.stopPropagation()}>
          {itemContent}
        </Link>
      </DropdownMenuItem>
    );
  }

  return (
    // The reason is on a wrapper: a disabled row takes no pointer, so its own
    // tooltip would never show.
    <div title={item.tooltip}>
      <DropdownMenuItem
        onClick={(e) => {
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
        className={className}
        disabled={item.disabled}
      >
        {itemContent}
      </DropdownMenuItem>
    </div>
  );
}

/** The rows of an action menu, its lines and its submenus, for a menu's content. */
export function ActionMenuItems({ items }: { items: ActionItem[] }) {
  return (
    <>
      {items.map((item, index) => (
        <React.Fragment key={index}>
          {/* Radix's separator is role="separator" and never focused, so the
              arrow keys move from the last item of one group to the first of
              the next. */}
          {item.separatorBefore ? <DropdownMenuSeparator /> : null}
          {item.children && item.children.length > 0 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={item.disabled} className={cn(item.className)}>
                {item.icon}
                <span className="line-clamp-1 flex-1 truncate">{item.itemTitle}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <ActionMenuItems items={item.children} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <ActionMenuItem item={item} />
          )}
        </React.Fragment>
      ))}
    </>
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
  const shown = useMemo(() => shownMenuItems(items, fileMenu), [items, fileMenu]);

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
        {dropdownTitle && (
          <div className={cn(MENU_GROUP_LABEL_CLASS, "pt-1")}>{dropdownTitle}</div>
        )}
        <ActionMenuItems items={shown} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

export default TableActionMenu;
