"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { FileTableColumnId } from "./useColumnWidths";

const DIVIDER = "h-[5px] border-0 border-l border-solid border-drive-border p-0 first:border-l-0 last:border-l-0";

/**
 * Each column's width until somebody drags it. The name takes what is left,
 * so it has none. In a narrow panel the others give way before it does.
 */
const COLUMN_CLASS: Record<FileTableColumnId, string | undefined> = {
  name: undefined,
  location: "w-[132px] @[45rem]:w-[180px]",
  size: "w-[84px] @[45rem]:w-[114px]",
  added_by: "w-[112px] @[45rem]:w-[160px]",
  date_uploaded: "w-[158px]",
  actions: "w-6",
};

/** The least room a name is given; past it the panel scrolls sideways. */
const NAME_MIN_PX = 200;
const NARROW_PX: Record<FileTableColumnId, number> = {
  name: NAME_MIN_PX,
  location: 132,
  size: 84,
  added_by: 112,
  date_uploaded: 158,
  actions: 24,
};

/**
 * The files table's frame: its insets in the panel, its columns and the 5px
 * of air under the last row, through which the column lines carry on. The
 * table and its loading rows both draw in it, so neither can shift the other.
 */
export default function FileTableFrame({
  columnIds,
  widths = {},
  head,
  children,
  label,
}: {
  columnIds: readonly FileTableColumnId[];
  /** Widths the reader chose, in px. */
  widths?: Partial<Record<FileTableColumnId, number>>;
  /** The `<thead>`. */
  head: ReactNode;
  /** The `<tbody>`. */
  children: ReactNode;
  /** Names the list, where its rows can be picked. */
  label?: string;
}) {
  const minWidth = columnIds.reduce((sum, id) => sum + (widths[id] ?? NARROW_PX[id]), 0);
  return (
    <div data-files-table className="w-full pl-[7px] pr-[9px] @container">
      <table
        // Rows can be picked, several at a time, which a plain table cannot say.
        role={label ? "grid" : undefined}
        aria-multiselectable={label ? true : undefined}
        aria-label={label}
        className="w-full table-fixed border-separate border-spacing-0 whitespace-nowrap"
        style={{ minWidth }}
      >
        <colgroup>
          {columnIds.map((id) => (
            <col
              key={id}
              className={cn(COLUMN_CLASS[id])}
              style={widths[id] === undefined ? undefined : { width: widths[id] }}
            />
          ))}
        </colgroup>
        {head}
        {children}
        {/* A body of its own, so it never counts as a stripe. */}
        <tbody aria-hidden>
          <tr>
            {columnIds.map((id) => (
              <td key={id} className={DIVIDER} />
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
