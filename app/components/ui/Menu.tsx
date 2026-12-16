"use client";

import React, { memo, useEffect, useId, useMemo, useState } from "react";
import Link from "next/link";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  MENU_ITEM_DESTRUCTIVE_CLASS,
} from "@/components/ui/dropdown-menu";
import { Check, Loader2 } from "lucide-react";
import { lastInputWasPointer } from "@/lib/utils/input-modality";
import { cn } from "@/lib/utils";

/**
 * One entry in a menu, and the one item type every menu in the app uses: the
 * row menu, the selection menu and its bar, the preview menu, "+ New".
 */
export interface MenuItem {
  /** Stable id for React; the label when it is a string and this is unset. */
  key?: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  /** What choosing it does. Not called while it is disabled or loading. */
  onSelect?: (event?: React.MouseEvent) => void;
  /** A link instead of an action: opens this route. */
  href?: string;
  /** Red, after a line that sets it apart (Move to Trash, Delete, Leave). */
  destructive?: boolean;
  /** Shown but not chosen. Give `disabledReason` so nobody has to guess. */
  disabled?: boolean;
  /**
   * Why it is disabled, in a few words ("A download is already running").
   * Drawn under the label and read out with it; the item stays reachable by
   * keyboard so a screen reader can hear it.
   */
  disabledReason?: string;
  /** A spinner in place of the icon; the item cannot be chosen meanwhile. */
  loading?: boolean;
  /** Choosing it leaves the menu open, to show `loading` while it runs. */
  keepOpen?: boolean;
  /** Not drawn at all. */
  hidden?: boolean;
  /** A line above this item, to start a group ("Upload files" after "New folder"). */
  separatorBefore?: boolean;
  /** The keys that do the same ("⌘R"), at the end of the row. */
  shortcut?: string;
  /** One of a few choices: a tick at the end of the row that is in force. */
  checked?: boolean;
  /** Opens these beside the menu. The item then has no action of its own. */
  items?: MenuItem[];
}

/** A viewport point, straight from a `contextmenu` event. */
export interface MenuPointer {
  x: number;
  y: number;
}

export interface MenuProps {
  /**
   * What the menu acts on ("File actions", "Selection actions"): its
   * accessible name. Drawn as a small heading only with `showLabel`.
   */
  label: string;
  showLabel?: boolean;
  items: MenuItem[];
  /** The trigger, rendered as is (`asChild`). */
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  /** Which edge of the trigger the menu lines up with. `end` by default. */
  align?: "start" | "center" | "end";
  /** Open the menu AT this point (a right-click on the row), not at the trigger. */
  pointer?: MenuPointer | null;
  /** Extra classes for the trigger wrapper. */
  triggerClassName?: string;
}
/* eslint-enable no-unused-vars */

/** Room kept around a menu; the top clears the app's top bar at any width. */
const MENU_COLLISION_PADDING = { top: 56, right: 8, bottom: 8, left: 8 };

function itemKey(item: MenuItem, index: number): string {
  if (item.key) return item.key;
  return typeof item.label === "string" ? `${item.label}-${index}` : String(index);
}

/** The rows of a menu, and of each menu that opens beside it. */
function MenuRows({
  items,
  reasonIdBase,
  close,
}: {
  items: MenuItem[];
  reasonIdBase: string;
  close: () => void;
}) {
  return (
    <>
      {items.map((item, index) => {
      const previous = items[index - 1];
      const lineBefore =
        index > 0 &&
        (item.separatorBefore || (item.destructive && !previous.destructive));
      const blocked = Boolean(item.disabled || item.loading);
      const key = itemKey(item, index);
      const reasonId = item.disabled && item.disabledReason ? `${reasonIdBase}-${index}` : undefined;
      const body = (
        <>
          {item.loading ? <Loader2 className="animate-spin" /> : item.icon}
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{item.label}</span>
            {reasonId ? (
              // Hidden from the name, so the item is still called by its
              // label; read out as its description instead.
              <span
                id={reasonId}
                aria-hidden
                className="whitespace-normal text-body-04 text-drive-text-muted"
              >
                {item.disabledReason}
              </span>
            ) : null}
          </span>
          {item.shortcut ? (
            <span aria-hidden className="ml-auto pl-3 font-mono text-[11px] text-drive-text-subtle">
              {item.shortcut}
            </span>
          ) : null}
          {item.checked ? <Check aria-hidden className="ml-auto" /> : null}
        </>
      );
      const className = cn(
        item.destructive && MENU_ITEM_DESTRUCTIVE_CLASS,
        reasonId && "items-start [&>svg]:mt-0.5",
        blocked && "cursor-not-allowed opacity-60",
      );
      return (
        <React.Fragment key={key}>
          {lineBefore ? <DropdownMenuSeparator /> : null}
          {item.items ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={blocked} className={className}>
                {body}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <MenuRows
                  items={item.items.filter((child) => !child.hidden)}
                  reasonIdBase={`${reasonIdBase}-${index}`}
                  close={close}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : item.href && !blocked ? (
            <DropdownMenuItem asChild className={className}>
              <Link href={item.href} onClick={(event) => event.stopPropagation()}>
                {body}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              className={className}
              // With a reason, stay reachable so it can be read out;
              // without one, Radix skips it like any disabled item.
              disabled={blocked && !reasonId}
              aria-disabled={blocked || undefined}
              // A tick alone says nothing to a screen reader.
              {...(item.checked === undefined
                ? {}
                : { role: "menuitemradio", "aria-checked": item.checked })}
              aria-describedby={reasonId}
              // The reason as the pointer's tooltip too, as before.
              title={item.disabledReason}
              onSelect={(event) => {
                if (blocked || item.keepOpen) event.preventDefault();
              }}
              onClick={(event) => {
                event.stopPropagation();
                if (blocked) {
                  event.preventDefault();
                  if (item.disabled && !reasonId) close();
                  return;
                }
                item.onSelect?.(event);
              }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              {body}
            </DropdownMenuItem>
          )}
        </React.Fragment>
      );
      })}
    </>
  );
}

/**
 * The app's one menu: the design's 220px card, keyboard support from Radix
 * (arrows, Home and End, type to jump, Escape), a line before the destructive
 * entries, and a reason under any entry that cannot be chosen.
 */
const Menu = memo(function Menu({
  label,
  showLabel = false,
  items,
  children,
  open,
  onOpenChange,
  disabled = false,
  align,
  pointer,
  triggerClassName,
}: MenuProps) {
  const visibleItems = useMemo(() => items.filter((item) => !item.hidden), [items]);
  const reasonIdBase = useId();

  /**
   * The anchor Radix is using, which lags `pointer` on the way down: dropping
   * the cursor anchor the instant the menu closes hands it back to the button
   * while the close animation runs, so the menu would jump there and fade out.
   * Released on a timer, since a menu with no exit animation never fires
   * `animationend`.
   */
  const [anchor, setAnchor] = useState<MenuPointer | null>(pointer ?? null);
  useEffect(() => {
    if (pointer) setAnchor(pointer);
  }, [pointer]);

  const [selfOpen, setSelfOpen] = useState(false);
  const isOpen = open ?? selfOpen;

  useEffect(() => {
    if (isOpen || !anchor) return;
    const id = window.setTimeout(() => setAnchor(null), 200);
    return () => window.clearTimeout(id);
  }, [anchor, isOpen]);

  /**
   * What the menu shows, held still while it fades out: callers build items
   * from state that changes the instant the menu closes (the table clears the
   * open row), and the wrong list would flash up during the exit animation.
   * Set during render, so the first frame is right both ways.
   */
  const [shown, setShown] = useState({ items: visibleItems, label });
  if (isOpen && (shown.items !== visibleItems || shown.label !== label)) {
    setShown({ items: visibleItems, label });
  }

  const close = () => {
    setSelfOpen(false);
    onOpenChange?.(false);
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setSelfOpen(next);
        onOpenChange?.(next);
      }}
    >
      {anchor ? (
        <>
          {/* Radix anchors a menu to its trigger, so for a right-click the
              trigger IS the cursor: a fixed, invisible span at that point.
              The visible button still renders, just not as the trigger. */}
          <DropdownMenuTrigger asChild>
            <span
              aria-hidden
              className="pointer-events-none fixed block size-0"
              style={{ left: anchor.x, top: anchor.y }}
            />
          </DropdownMenuTrigger>
          {children}
        </>
      ) : (
        <DropdownMenuTrigger className={triggerClassName} asChild disabled={disabled}>
          {children}
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        align={align ?? (anchor ? "start" : "end")}
        // A menu closed with the mouse leaves no focus ring on its trigger;
        // Escape and Enter still hand focus back, ring and all.
        onCloseAutoFocus={(event) => {
          if (anchor || lastInputWasPointer()) event.preventDefault();
        }}
        aria-label={shown.label}
        aria-labelledby={undefined}
        // Kept below the app's top bar: a long menu flipped up from a low
        // row used to cover it. Too tall for the room left, it scrolls.
        collisionPadding={MENU_COLLISION_PADDING}
        className="flex max-h-[var(--radix-dropdown-menu-content-available-height)] w-[220px] flex-col gap-0.5 overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {showLabel ? (
          <div className="px-2.5 pb-1 pt-1.5 font-mono text-mono-stat uppercase text-drive-text-subtle">
            {shown.label}
          </div>
        ) : null}
        <MenuRows items={shown.items} reasonIdBase={reasonIdBase} close={close} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

export default Menu;
