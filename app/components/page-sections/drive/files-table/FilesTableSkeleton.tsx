"use client";

import React from "react";
import * as TableModule from "@/components/ui/alt-table";
import { cn } from "@/lib/utils";
import Skeleton from "@/components/ui/skeleton";

import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_HEADER_CELL_CLASS,
  FILE_TABLE_STRIPE_CLASS,
} from "./fileTableStyles";

interface FilesTableSkeletonProps {
  isRecentFiles?: boolean;
  rows?: number;
  /** Match the real table's Added by column inside a shared drive. */
  showUploadedBy?: boolean;
}

// Mirrors `DEFAULT_COLUMN_WIDTHS_*` in useColumnWidths.ts so
// the skeleton sits at the same column widths as the real table — when the
// data loads the columns don't shift.
const COLUMN_WIDTHS: Record<string, number> = {
  name: 61,
  size: 10,
  date_uploaded: 15,
  type: 10,
  actions: 4,
};

const COLUMN_WIDTHS_WITH_UPLOADER: Record<string, number> = {
  name: 44,
  size: 10,
  added_by: 17,
  date_uploaded: 15,
  type: 10,
  actions: 4,
};

const BASE_COLUMNS: Array<{
  id: string;
  label: string;
  skeletonWidth: string;
}> = [
  { id: "name", label: "Name", skeletonWidth: "70%" },
  { id: "size", label: "Size", skeletonWidth: "55%" },
  { id: "date_uploaded", label: "Date Added", skeletonWidth: "65%" },
  { id: "type", label: "File Type", skeletonWidth: "50%" },
  { id: "actions", label: "", skeletonWidth: "20px" },
];

const UPLOADER_COLUMN = {
  id: "added_by",
  label: "Added by",
  skeletonWidth: "55%",
};

const SKELETON_BAR_CLASS =
  "rounded-full bg-drive-skeleton animate-pulse";

/**
 * Table-shaped skeleton rendered while the real FilesTable data is loading.
 * Mirrors the visible header labels and column widths of useFilesTableColumns.tsx
 * so there is no visual jump when the real rows replace the placeholders.
 */
const FilesTableSkeleton: React.FC<FilesTableSkeletonProps> = ({
  isRecentFiles = false,
  rows,
  showUploadedBy = false,
}) => {
  const widths = showUploadedBy ? COLUMN_WIDTHS_WITH_UPLOADER : COLUMN_WIDTHS;
  const columns = showUploadedBy
    ? [
        BASE_COLUMNS[0],
        BASE_COLUMNS[1],
        UPLOADER_COLUMN,
        ...BASE_COLUMNS.slice(2),
      ]
    : BASE_COLUMNS;

  return (
  <div
    className={cn(
      "flex flex-col gap-y-8 relative",
      // The 700px floor is for the lazily-revealed list, whose final height
      // nothing knows in advance. A paged table DOES know: its caller passes
      // the page size, so the skeleton is exactly as tall as the rows about
      // to replace it. Keeping the floor there paints a full-height block for
      // a ten-row page and then collapses, which is the jump the skeleton is
      // supposed to prevent.
      !isRecentFiles && rows === undefined && "min-h-[43.75rem]",
    )}
  >
    <div className="w-full relative">
      <TableModule.TableWrapper
        className="rounded-none border-0 bg-transparent"
      >
        <table
          className="w-full table-fixed border-collapse"
          style={{ borderSpacing: 0 }}
        >
          <colgroup>
            {columns.map((col) => (
              <col
                key={col.id}
                style={{ width: `${widths[col.id]}%` }}
              />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b border-drive-border">
              {columns.map((col) => (
                <th
                  key={col.id}
                  className={cn(
                    FILE_TABLE_HEADER_CELL_CLASS,
                    "text-left hover:bg-transparent",
                    // Past the rail, as in the real header.
                    col.id === "name" && "pl-9",
                  )}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows ?? (isRecentFiles ? 5 : 8) }).map((_, rowIndex) => (
              <tr
                key={`skeleton-row-${rowIndex}`}
                className={cn("border-b-0", FILE_TABLE_STRIPE_CLASS)}
              >
                {columns.map((col) => (
                  <td
                    key={`skeleton-cell-${rowIndex}-${col.id}`}
                    className={cn(
                      FILE_TABLE_CELL_CLASS,
                      col.id === "name" && "pl-9",
                      col.id === "actions" && "text-center px-0",
                    )}
                  >
                    <Skeleton
                      height="0.75rem"
                      width={col.skeletonWidth}
                      className={cn(
                        SKELETON_BAR_CLASS,
                        col.id === "actions" && "mx-auto",
                      )}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableModule.TableWrapper>
    </div>
  </div>
  );
};

export default FilesTableSkeleton;

/**
 * Inline skeleton rows used when an inline-expanded folder is loading its
 * children. Renders as flat `<tr>` siblings inside the outer FilesTable so
 * column borders line up with the parent rows (mirrors the layout
 * convention documented in ExpandedFolderRows.tsx).
 */
export const FolderRowsSkeleton: React.FC<{
  rows?: number;
  orderedColumnIds: string[];
  /** Pixel offset that aligns the leading skeleton bar with the nested
   *  row's chevron slot (matches `depthIndentStyle` in ExpandedFolderRows
   *  so the skeleton lines up with the children that follow). */
  nameIndentPx: number;
  /**
   * Renders each skeleton `<tr>` (default: a plain one). The expanded
   * folder passes a drop target, so a drop on its loading rows lands in it.
   */
  renderRow?: (row: { key: string; className: string; children: React.ReactNode }) => React.ReactNode;
}> = ({ rows = 3, orderedColumnIds, nameIndentPx, renderRow = defaultRow }) => {
  const skeletonByColumn: Record<string, string> = {
    name: "60%",
    size: "55%",
    added_by: "55%",
    date_uploaded: "65%",
    type: "50%",
    actions: "20px",
  };

  return (
    <>
      {Array.from({ length: rows }).map((_, rowIndex) =>
        renderRow({
          key: `folder-skeleton-row-${rowIndex}`,
          className:
            cn("border-b-0", FILE_TABLE_STRIPE_CLASS),
          children: orderedColumnIds.map((columnId) => {
            const isName = columnId === "name";
            const isActions = columnId === "actions";
            return (
              <td
                key={`folder-skeleton-${rowIndex}-${columnId}`}
                className={cn(
                  FILE_TABLE_CELL_CLASS,
                  isActions && "text-center px-0",
                  isName && "p-0",
                )}
              >
                {isName ? (
                  <div
                    className="flex min-h-[26px] items-center pr-2"
                    style={{ paddingLeft: `${nameIndentPx}px` }}
                  >
                    <Skeleton
                      height="0.75rem"
                      width={skeletonByColumn[columnId]}
                      className={SKELETON_BAR_CLASS}
                    />
                  </div>
                ) : (
                  <Skeleton
                    height="0.75rem"
                    width={skeletonByColumn[columnId] ?? "60%"}
                    className={cn(
                      SKELETON_BAR_CLASS,
                      isActions && "mx-auto",
                    )}
                  />
                )}
              </td>
            );
          }),
        }),
      )}
    </>
  );
};

function defaultRow({ key, className, children }: { key: string; className: string; children: React.ReactNode }) {
  return (
    <tr key={key} className={className}>
      {children}
    </tr>
  );
}
