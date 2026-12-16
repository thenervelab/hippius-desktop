"use client";

import React from "react";

import { Icons } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import TableActionMenu, { type ActionItem } from "@/components/ui/alt-table/TableActionMenu";
import { cn } from "@/lib/utils";

/** On everything in a row that answers its own click, so it never opens the row. */
export const ROW_ACTION_AREA = "row-action-area";

interface Fact {
  text: React.ReactNode;
  title?: string;
}

/**
 * A drive's size, file count and date. Each has its own width, so the same
 * fact sits under the same fact from row to row and a list can be read down.
 * A fact nobody knows leaves its place empty.
 */
export function DriveRowFacts({
  size,
  files,
  date,
}: {
  size?: Fact;
  files?: Fact;
  date?: Fact;
}) {
  if (!size && !files && !date) return null;
  const iconClass = "size-3.5 shrink-0 text-drive-accent-link";
  const factClass = "flex items-center gap-1 whitespace-nowrap";
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-body-04 tabular-nums text-drive-text-account">
      <span className={cn(factClass, "min-w-[84px]")} title={size?.title}>
        {size && (
          <>
            <Icons.Database className={iconClass} />
            {size.text}
          </>
        )}
      </span>
      <span className={cn(factClass, "min-w-[96px]")} title={files?.title}>
        {files && (
          <>
            <Icons.Folders className={iconClass} />
            {files.text}
          </>
        )}
      </span>
      {date && (
        <span className={factClass} title={date.title}>
          <Icons.Clock8 className={iconClass} />
          {date.text}
        </span>
      )}
    </div>
  );
}

/** "1 file", "1,290 files". */
export function fileCountLabel(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "file" : "files"}`;
}

/**
 * One drive, the same in every list that shows drives: My Drive, Settings,
 * and both halves of Shared. The folder is blue for a drive on this computer
 * and grey for one that is only on the server.
 *
 * A click anywhere on the row opens it; the name is the button the keyboard
 * and a screen reader use for that.
 */
export default function DriveRow({
  name,
  nameTitle,
  onThisComputer,
  marks,
  facts,
  detail,
  notes,
  action,
  menuItems,
  onOpen,
  onContextMenu,
  dimmed = false,
}: {
  name: string;
  /** The name's tooltip; the name itself when unset. */
  nameTitle?: string;
  onThisComputer: boolean;
  /** Pills and chips after the name. */
  marks?: React.ReactNode;
  facts?: React.ReactNode;
  /** The line under the facts: where the drive is on disk, or whose it is. */
  detail?: React.ReactNode;
  /** Anything that needs a sentence: an error, a folder macOS treats apart. */
  notes?: React.ReactNode;
  /** A control of the row's own, before its menu. */
  action?: React.ReactNode;
  menuItems?: ActionItem[];
  onOpen?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Access is frozen: readable, not active. */
  dimmed?: boolean;
}) {
  const nameClass = "min-w-0 truncate text-body-03 text-drive-text";
  return (
    <div
      onClick={
        onOpen
          ? (e) => {
              if ((e.target as HTMLElement).closest(`.${ROW_ACTION_AREA}`)) return;
              onOpen();
            }
          : undefined
      }
      onContextMenu={onContextMenu}
      className={cn(
        "flex items-start gap-2 py-3 pl-2.5 pr-2 transition-colors",
        onOpen && "cursor-pointer hover:bg-drive-row-unread",
        dimmed && "opacity-80",
      )}
    >
      <Icons.Folder
        className={cn(
          "mt-px size-[18px] shrink-0",
          onThisComputer ? "text-drive-accent-link" : "text-drive-text-subtle",
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
          {onOpen ? (
            // No handler of its own: its click reaches the row's.
            <button
              type="button"
              aria-label={`Open ${name}`}
              title={nameTitle ?? name}
              className={cn(
                nameClass,
                "rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
              )}
            >
              {name}
            </button>
          ) : (
            <span className={nameClass} title={nameTitle ?? name}>
              {name}
            </span>
          )}
          {marks}
        </div>
        {facts}
        {detail && (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-body-03 text-drive-text-subtle">
            {detail}
          </div>
        )}
        {notes}
      </div>

      {(action || menuItems) && (
        <div className={cn(ROW_ACTION_AREA, "flex shrink-0 cursor-default items-center gap-1")}>
          {action}
          {menuItems && (
            <TableActionMenu dropdownTitle="" items={menuItems}>
              {/* An icon alone: without a name a screen reader says only "button". */}
              <IconButton label={`Actions for ${name}`}>
                <Icons.EllipsisVertical className="size-[18px]" />
              </IconButton>
            </TableActionMenu>
          )}
        </div>
      )}
    </div>
  );
}
