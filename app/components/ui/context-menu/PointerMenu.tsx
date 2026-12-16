"use client";

import { useEffect, useMemo, useRef } from "react";

import {
  ActionMenuItems,
  keepClickInMenu,
  shownMenuItems,
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * A right-click menu: the same menu the three dots open, at the pointer. The
 * keyboard, the submenus and staying inside the window come with it. Rendered
 * while it is open; `onClose` runs after an item is chosen as well.
 */
export default function PointerMenu({
  x,
  y,
  label,
  items,
  onClose,
  fileMenu = false,
}: {
  /** Viewport coordinates, straight from the `contextmenu` event. */
  x: number;
  y: number;
  /** What the menu acts on: its name for a screen reader. */
  label: string;
  items: ActionItem[];
  onClose: () => void;
  /** Regroup as a file's menu (`TableActionMenu`). */
  fileMenu?: boolean;
}) {
  const shown = useMemo(() => shownMenuItems(items, fileMenu), [items, fileMenu]);
  // The menu takes focus while it is open and gives it back to where it was.
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);

  if (shown.length === 0) return null;
  return (
    // Not modal: a right-click on another row moves the menu there at once.
    <DropdownMenu open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          className="pointer-events-none fixed block size-0"
          style={{ left: x, top: y }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        key={`${x}:${y}`}
        side="right"
        align="start"
        sideOffset={2}
        aria-label={label}
        aria-labelledby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
        }}
        onClick={keepClickInMenu}
        onContextMenu={(event) => event.preventDefault()}
      >
        <ActionMenuItems items={shown} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
