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
 * A drive's size, file count and date, run together with a dot between. A fact
 * nobody knows is left out with its dot, so the ones that are known never
 * stand apart with a gap where it would be.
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
  const facts = [
    size && { ...size, Icon: Icons.Database },
    files && { ...files, Icon: Icons.Folders },
    date && { ...date, Icon: Icons.Clock8 },
  ].filter((fact) => fact !== undefined);
  if (facts.length === 0) return null;
  return (
    <div className="flex min-h-3.5 flex-wrap items-center gap-x-[5.5px] gap-y-1 text-[10px] font-medium leading-none tracking-[-0.2px] text-drive-text-nav">
      {facts.map(({ Icon, text, title }, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span aria-hidden className="size-[2.5px] shrink-0 rounded-full bg-drive-text-faint" />}
          <span className="flex items-center gap-[2.5px] whitespace-nowrap" title={title}>
            <Icon aria-hidden className="size-3.5 shrink-0 text-drive-accent-deep" />
            {text}
          </span>
        </React.Fragment>
      ))}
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
        "flex items-start gap-[7px] pb-2.5 pl-[9px] pr-0.5 pt-[11px] transition-colors",
        onOpen && "cursor-pointer hover:bg-drive-row-unread",
        dimmed && "opacity-80",
      )}
    >
      <Icons.Folder
        className={cn(
          "mt-px size-[18px] shrink-0",
          onThisComputer ? "text-drive-accent-deep" : "text-drive-text-subtle",
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-[21px] flex-wrap items-center gap-x-2 gap-y-1">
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
        {(facts || detail || notes) && (
          <div className="mt-2 flex min-w-0 flex-col gap-2 pl-[5px] empty:hidden">
            {facts}
            {detail && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-[14px] font-medium leading-[18px] tracking-[-0.28px] text-drive-text-faint">
                {detail}
              </div>
            )}
            {notes}
          </div>
        )}
      </div>

      {(action || menuItems) && (
        <div className={cn(ROW_ACTION_AREA, "flex shrink-0 cursor-default items-center gap-1 self-center")}>
          {action}
          {menuItems && (
            <TableActionMenu dropdownTitle="" items={menuItems}>
              {/* An icon alone: without a name a screen reader says only "button". */}
              <IconButton label={`Actions for ${name}`} className="text-drive-text">
                <Icons.EllipsisVertical className="size-[18px]" />
              </IconButton>
            </TableActionMenu>
          )}
        </div>
      )}
    </div>
  );
}
