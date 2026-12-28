"use client";

import React, { useMemo } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type OnChangeFn,
  type SortingState,
} from "@tanstack/react-table";

import { FormattedTimestamp, Skeleton } from "@/components/ui";
import * as TableModule from "@/components/ui/alt-table";
import Checkbox from "@/components/ui/Checkbox";
import { useLatestRef } from "@/app/lib/hooks/useLatestRef";
import { cn } from "@/lib/utils";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { formatBytes } from "@/lib/utils/formatBytes";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";

import { getNodeCheckState, type TreeNode } from "./remoteTree";

const columnHelper = createColumnHelper<TreeNode>();

/** The columns and their widths; Name takes what is left. */
const COLUMNS = [
  { id: "name", label: "Name", width: undefined },
  { id: "size", label: "Size", width: 88 },
  { id: "date", label: "Date Added", width: 168 },
  { id: "type", label: "File Type", width: 104 },
] as const;

const HEAD_CELL =
  "h-8 border-x-0 border-b border-r border-drive-border bg-drive-surface px-2 py-0 text-left text-body-04 text-drive-text-subtle first:pl-3 last:border-r-0";
const CELL =
  "border-x-0 border-r border-drive-border px-2 py-[5px] text-body-04 text-drive-text-muted first:pl-3 last:border-r-0";
const ROW = "border-b-0 odd:bg-drive-surface even:bg-drive-row-unread";

function Columns() {
  return (
    <colgroup>
      {COLUMNS.map((col) => (
        <col key={col.id} style={col.width ? { width: col.width } : undefined} />
      ))}
    </colgroup>
  );
}

/** The table's own columns and rows, with nothing in them yet. */
export function RemoteFilesTableSkeleton() {
  return (
    <table aria-hidden className="w-full table-fixed border-collapse">
      <Columns />
      <thead>
        <tr>
          {COLUMNS.map((col) => (
            <th key={col.id} className={cn(HEAD_CELL, "font-medium")}>
              {col.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: 8 }).map((_, i) => (
          <tr key={i} className={ROW}>
            <td className={CELL}>
              <div className="flex h-5 items-center gap-2">
                <Skeleton width={16} height={16} />
                <Skeleton width={16} height={16} />
                <Skeleton width={140} height={12} />
              </div>
            </td>
            <td className={CELL}>
              <Skeleton width={48} height={12} />
            </td>
            <td className={CELL}>
              <Skeleton width={104} height={12} />
            </td>
            <td className={CELL}>
              <Skeleton width={56} height={12} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * One folder's files and folders, each with its checkbox. A folder's box is
 * mixed while only some of what is in it is ticked, and its row opens it.
 */
export default function RemoteFilesTable({
  entries,
  selected,
  sorting,
  onSortingChange,
  onToggle,
  onEnterFolder,
}: {
  entries: TreeNode[];
  selected: Set<string>;
  sorting: SortingState;
  onSortingChange: OnChangeFn<SortingState>;
  onToggle: (node: TreeNode) => void;
  onEnterFolder: (node: TreeNode) => void;
}) {
  const latest = useLatestRef({ selected, onToggle });
  const columns = useMemo(
    () => [
      columnHelper.accessor("name", {
        id: "name",
        header: "Name",
        enableSorting: true,
        sortingFn: (a, b) => {
          if (a.original.isFolder !== b.original.isFolder) {
            return a.original.isFolder ? -1 : 1;
          }
          return a.original.name.localeCompare(b.original.name);
        },
        cell: ({ row }) => {
          const node = row.original;
          const state = getNodeCheckState(node, latest.current.selected);
          const { fileFormat } = getFilePartsFromFileName(node.name);
          const { icon: Icon, color } = getFileIcon(
            getFileTypeFromExtension(fileFormat || null) ?? undefined,
            node.isFolder,
          );
          const nameClass = "min-w-0 truncate text-body-04 text-drive-text";
          return (
            <div className="flex h-5 min-w-0 items-center gap-2">
              <Checkbox
                size="md"
                checked={state === "checked"}
                indeterminate={state === "indeterminate"}
                onChange={() => latest.current.onToggle(node)}
                ariaLabel={`Select ${node.name}`}
                className="shrink-0"
              />
              <Icon className={cn("size-4 shrink-0", color)} />
              {node.isFolder ? (
                // No handler of its own: its click reaches the row's.
                <button
                  type="button"
                  title={node.name}
                  aria-label={`Open ${node.name}`}
                  className={cn(
                    nameClass,
                    "rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
                  )}
                >
                  {node.name}
                </button>
              ) : (
                <span className={nameClass} title={node.name}>
                  {node.name}
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor("size_bytes", {
        id: "size",
        header: "Size",
        enableSorting: true,
        cell: ({ getValue }) => {
          const value = getValue();
          return <div className="truncate tabular-nums">{value > 0 ? formatBytes(value) : "—"}</div>;
        },
      }),
      columnHelper.accessor("timestamp", {
        id: "date",
        header: "Date Added",
        enableSorting: true,
        cell: ({ getValue }) => {
          const ts = getValue();
          if (!ts) return <div className="truncate">{"—"}</div>;
          return (
            <FormattedTimestamp
              timestamp={ts}
              className="truncate text-body-04 tabular-nums text-drive-text-muted"
            />
          );
        },
      }),
      columnHelper.accessor("typeLabel", {
        id: "type",
        header: "File Type",
        enableSorting: true,
        cell: ({ getValue }) => <div className="truncate">{getValue()}</div>,
      }),
    ],
    [latest],
  );

  const table = useReactTable({
    data: entries,
    columns,
    state: { sorting },
    onSortingChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualSorting: false,
    enableRowSelection: false,
    enableMultiRowSelection: false,
  });

  return (
    <table className="w-full table-fixed border-collapse">
      <Columns />
      <TableModule.THead>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableModule.Tr key={headerGroup.id}>
            {headerGroup.headers.map((header) => (
              <TableModule.Th
                key={header.id}
                header={header}
                align="left"
                disableResize
                disableUppercase
                sortIcon="rotating"
                activeSortClassName="text-drive-accent-link"
                className={cn(HEAD_CELL, "sticky top-0 z-[1] shadow-[inset_0_-1px_0_var(--drive-border)] hover:bg-drive-row-unread")}
              />
            ))}
          </TableModule.Tr>
        ))}
      </TableModule.THead>
      <TableModule.TBody>
        {table.getRowModel().rows.map((row) => {
          const node = row.original;
          return (
            <TableModule.Tr
              key={row.id}
              transparent
              className={cn(ROW, "hover:bg-drive-row-active", node.isFolder && "cursor-pointer")}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('[role="checkbox"]')) return;
                if (node.isFolder) onEnterFolder(node);
              }}
            >
              {row.getVisibleCells().map((cell) => (
                <TableModule.Td key={cell.id} cell={cell} className={CELL} />
              ))}
            </TableModule.Tr>
          );
        })}
      </TableModule.TBody>
    </table>
  );
}
