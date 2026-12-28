"use client";

import React from "react";

import Skeleton from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_HEADER_CELL_CLASS,
  FILE_TABLE_NAME_START_PX,
  FILE_TABLE_STRIPE_CLASS,
} from "./fileTableStyles";
import FileTableFrame from "./FileTableFrame";
import { nameStartPx } from "./FolderRail";
import { fileTableColumnIds, type FileTableColumnId } from "./useColumnWidths";

/** The heading each column gets, as `useFilesTableColumns` names it. */
const LABEL: Record<FileTableColumnId, string> = {
  name: "Name",
  location: "Location",
  size: "Size",
  added_by: "Added by",
  date_uploaded: "Date Added",
  actions: "",
};

/** How much of its column a bar fills; none where the dots only show on hover. */
const BAR_WIDTH: Record<string, string | undefined> = {
  name: "40%",
  location: "55%",
  size: "55%",
  added_by: "55%",
  date_uploaded: "65%",
};

const BAR_CLASS = "rounded-full bg-drive-skeleton animate-pulse";

/** The table while its rows are read: its headings and columns, with bars for rows. */
export default function FilesTableSkeleton({
  rows = 8,
  showUploadedBy = false,
  showLocation = false,
}: {
  rows?: number;
  /** Match the real table's Added by column inside a shared drive. */
  showUploadedBy?: boolean;
  /** Match the real table's Location column on a list that mixes drives. */
  showLocation?: boolean;
}) {
  const columnIds = fileTableColumnIds(showUploadedBy, showLocation);
  return (
    <FileTableFrame
      columnIds={columnIds}
      head={
        <thead>
          <tr>
            {columnIds.map((id) => (
              <th
                key={id}
                className={cn(FILE_TABLE_HEADER_CELL_CLASS, "text-left")}
                style={id === "name" ? { paddingLeft: FILE_TABLE_NAME_START_PX } : undefined}
              >
                {LABEL[id]}
              </th>
            ))}
          </tr>
        </thead>
      }
    >
      <tbody>
        <FolderRowsSkeleton rows={rows} orderedColumnIds={columnIds} />
      </tbody>
    </FileTableFrame>
  );
}

/**
 * Loading rows as flat `<tr>`s, for a table body: the whole table's, the next
 * page's, or an expanded folder's, `level` deep.
 */
export const FolderRowsSkeleton: React.FC<{
  rows?: number;
  orderedColumnIds: readonly string[];
  /** 0 for the table's own rows, 1 for an open folder's, and so on. */
  level?: number;
  /** False where the list shows no folder: the bars start where its names do. */
  showRail?: boolean;
  /**
   * Renders each skeleton `<tr>` (default: a plain one). The expanded
   * folder passes a drop target, so a drop on its loading rows lands in it.
   */
  renderRow?: (row: { key: string; className: string; children: React.ReactNode }) => React.ReactNode;
}> = ({ rows = 3, orderedColumnIds, level = 0, showRail = true, renderRow = defaultRow }) => (
  <>
    {Array.from({ length: rows }).map((_, rowIndex) =>
      renderRow({
        key: `folder-skeleton-row-${rowIndex}`,
        className: cn("border-b-0", FILE_TABLE_STRIPE_CLASS),
        children: orderedColumnIds.map((columnId) => {
          const width = columnId in BAR_WIDTH ? BAR_WIDTH[columnId] : columnId === "actions" ? undefined : "60%";
          return (
            <td
              key={columnId}
              className={cn(FILE_TABLE_CELL_CLASS, (columnId === "name" || columnId === "actions") && "p-0")}
              style={columnId === "name" ? { paddingLeft: nameStartPx(level, showRail) } : undefined}
            >
              {width ? <Skeleton height="0.5rem" width={width} className={BAR_CLASS} /> : null}
            </td>
          );
        }),
      }),
    )}
  </>
);

function defaultRow({ key, className, children }: { key: string; className: string; children: React.ReactNode }) {
  return (
    <tr key={key} className={className}>
      {children}
    </tr>
  );
}
