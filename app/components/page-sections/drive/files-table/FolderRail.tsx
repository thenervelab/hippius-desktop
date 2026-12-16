"use client";

import React from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  FILE_TABLE_LEVEL_INDENT_PX,
  FILE_TABLE_NAME_START_PX,
} from "./fileTableStyles";
import { preserveClosestScrollPosition } from "./preserveClosestScrollPosition";

/** The slot before every name; files and folders keep the same one. */
const SLOT = "flex h-[26px] w-[17px] shrink-0 items-center justify-center";

/**
 * What is inside a name cell, for a row of the table and for one in an
 * expanded folder alike: the slot (a folder's chevron, a file's empty one, or
 * the checkbox while picking rows), then the name. `level` moves the whole of
 * it, so chevron, icon and name of a row always share one line.
 */
export function NameCellRail({
  level = 0,
  rail,
  children,
}: {
  /** 0 for the table's own rows, 1 for a folder's contents, and so on. */
  level?: number;
  rail?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className="flex h-[26px] min-w-0 items-center gap-2 pr-2"
      style={level > 0 ? { paddingLeft: level * FILE_TABLE_LEVEL_INDENT_PX } : undefined}
    >
      {rail ?? <span aria-hidden className={SLOT} />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Where the name cell's content starts at a level, for a placeholder bar. */
export const nameStartPx = (level: number) =>
  FILE_TABLE_NAME_START_PX + level * FILE_TABLE_LEVEL_INDENT_PX;

/**
 * A folder's chevron: a button where the folder opens in place, a plain mark
 * where it does not. A file has an empty slot of the same width.
 */
export const NameCellExpander = ({
  expanded,
  onToggle,
  interactive,
  isFolder,
}: {
  expanded: boolean;
  onToggle?: () => void;
  interactive: boolean;
  isFolder: boolean;
}) => {
  if (!isFolder) return <span aria-hidden className={SLOT} />;

  const Icon = expanded ? ChevronDown : ChevronRight;
  const icon = <Icon aria-hidden className="size-3" />;

  if (!interactive) return <span className={cn(SLOT, "text-drive-text-faint")}>{icon}</span>;

  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        preserveClosestScrollPosition(event.currentTarget, () => {
          onToggle?.();
        });
      }}
      className={cn(
        SLOT,
        "folder-expander-area relative rounded text-drive-text-faint transition-colors hover:text-drive-text",
        // The whole rail is the target, not the 6px mark in it.
        "before:absolute before:-inset-x-1 before:inset-y-0 before:content-['']",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
      )}
      aria-expanded={expanded}
      aria-label={expanded ? "Collapse folder" : "Expand folder"}
    >
      {icon}
    </button>
  );
};

/**
 * The same slot holding a row's checkbox while selecting, in the chevron's
 * place. A folder can still be opened in place from its menu.
 */
export const RailCheckbox = ({ children }: { children: React.ReactNode }) => (
  <div className={cn("checkbox-container", SLOT)}>{children}</div>
);
