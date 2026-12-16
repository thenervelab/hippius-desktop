"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from "@tanstack/react-table";
import { ChevronDown, ChevronRight, MoreVertical, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import TableActionMenu, { type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import * as TableModule from "@/app/components/ui/alt-table";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import FileCheckbox from "@/components/page-sections/drive/files-table/FileCheckbox";
import { FolderRowsSkeleton } from "@/components/page-sections/drive/files-table/FilesTableSkeleton";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_HEADER_CELL_CLASS,
  FILE_TABLE_META_TEXT_CLASS,
  FILE_TABLE_ROW_CLASS,
  FILE_TABLE_ROW_SELECTED_CLASS,
  SELECTION_COLUMN_WIDTH_PX,
} from "@/components/page-sections/drive/files-table/fileTableStyles";
import { macosNameCmp } from "@/app/lib/utils/fileSort";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFileTypeFromExtension } from "@/app/lib/utils/getTileTypeFromExtension";
import { formatBytes } from "@/lib/utils/formatBytes";
import { cn } from "@/lib/utils";
import type { TrashRow } from "@/app/lib/tauri/trash";
import {
  DELETE_FOREVER_BUTTON,
  daysUntilDeleted,
  deletedExact,
  deletedForeverIn,
  locationOf,
} from "@/app/lib/trash/copy";
import { restoreLabel, rowKey, rowStatus, sizeLabel } from "./trashRows";
import TrashFolderRows from "./TrashFolderRows";

export const NO_DELETE_REASON = "Only the drive's owner or a manager can delete forever.";

 * Column widths in px. "Deleted forever" is sized so its header never wraps;
 * Name and Location share what is left, down to the 900px window.
 */
const COLUMN_PX: Record<string, number> = {
  selection: SELECTION_COLUMN_WIDTH_PX,
  deleted: 136,
  size: 96,
  actions: 40,
};
const COLUMN_ORDER = ["selection", "name", "location", "deleted", "size", "actions"] as const;
const columnHelper = createColumnHelper<TrashRow>();

export type TrashTableProps = {
  accountId: string;
  /** Folders opened to see what they hold, by `rowKey`. */
  expanded: ReadonlySet<string>;
  onToggleExpanded: (row: TrashRow) => void;
  rows: TrashRow[];
  retention: number;
  selected: Set<string>;
  busy: boolean;
  onToggle: (row: TrashRow) => void;
  onToggleAll: () => void;
  /** Shift-click: the rows from the anchor to the clicked one become the selection. */
  onSelectRange: (rows: TrashRow[]) => void;
  onRestore: (row: TrashRow) => void;
  onDeleteForever: (row: TrashRow) => void;
};

/**
 * The Trash list, built from the same table parts as Drive's files table so
 * the two look the same. Unlike Drive, the checkbox column is always shown.
 */
export function TrashTable({
  accountId,
  expanded,
  onToggleExpanded,
  rows,
  retention,
  selected,
  busy,
  onToggle,
  onToggleAll,
  onSelectRange,
  onRestore,
  onDeleteForever,
}: TrashTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  // Shift-click extends from the last row clicked on its own, over the rows
  // in the order they are shown, as on Drive.
  const anchorRef = useRef<string | null>(null);
  const toggleRow = useCallback(
    (row: TrashRow) => {
      anchorRef.current = rowKey(row);
      onToggle(row);
    },
    [onToggle],
  );
  const selectedCount = rows.filter((r) => selected.has(rowKey(r))).length;
  const allSelected = rows.length > 0 && selectedCount === rows.length;
  // Files keep a chevron-wide spacer only when a folder is shown, so their names line up with the folders'.
  const hasFolder = rows.some((r) => r.isFolder);

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "selection",
        enableSorting: false,
        header: () => (
          <div className="flex h-full items-center justify-center">
            <FileCheckbox
              selected={allSelected}
              indeterminate={selectedCount > 0}
              onChange={onToggleAll}
              ariaLabel={allSelected ? "Clear selection" : "Select all"}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="flex h-full items-center justify-center">
            <FileCheckbox
              selected={selected.has(rowKey(row.original))}
              onChange={() => toggleRow(row.original)}
              ariaLabel={`Select ${row.original.name}`}
            />
          </div>
        ),
      }),
      columnHelper.accessor("name", {
        id: "name",
        header: "Name",
        sortingFn: (a, b, id) => macosNameCmp(a.getValue<string>(id), b.getValue<string>(id)),
        cell: ({ row }) => (
          <TrashNameCell row={row.original} spacer={hasFolder} open={expanded.has(rowKey(row.original))} onToggleOpen={onToggleExpanded} />
        ),
      }),
      columnHelper.accessor((r) => locationOf(r.driveName, r.parentPath), {
        id: "location",
        header: "Location",
        sortingFn: (a, b, id) => macosNameCmp(a.getValue<string>(id), b.getValue<string>(id)),
        cell: ({ getValue }) => (
          <div className={FILE_TABLE_META_TEXT_CLASS} title={getValue()}>
            {getValue()}
          </div>
        ),
      }),
      // Sorted by when the server deletes it forever, soonest first.
      columnHelper.accessor((r) => r.purgeAt || r.trashedAt + retention * 86_400, {
        id: "deleted",
        header: "Deleted forever",
        sortDescFirst: false,
        cell: ({ row }) => {
          const status = rowStatus(row.original);
          const exact = `Moved to Trash ${deletedExact(row.original.trashedAt)}`;
          return (
            <div className={FILE_TABLE_META_TEXT_CLASS} title={status ? `${status}. ${exact}` : exact}>
              {status ?? deletedForeverIn(daysUntilDeleted(row.original, retention))}
            </div>
          );
        },
      }),
      columnHelper.accessor("totalBytes", {
        id: "size",
        header: "Size",
        cell: ({ row }) => <div className={FILE_TABLE_META_TEXT_CLASS}>{sizeLabel(row.original, formatBytes)}</div>,
      }),
      columnHelper.display({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <TrashRowMenu row={row.original} busy={busy} onRestore={onRestore} onDeleteForever={onDeleteForever} />
        ),
      }),
    ],
    [allSelected, selectedCount, selected, busy, retention, toggleRow, onToggleAll, onRestore, onDeleteForever, expanded, onToggleExpanded, hasFolder],
  );

  const table = useReactTable({
    columns,
    data: rows,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: rowKey,
  });

  return (
    <TrashTableFrame>
      <TableModule.THead className="!bg-transparent">
        {table.getHeaderGroups().map((group) => (
          <TableModule.Tr key={group.id} className="border-b-grey-dark-100 dark:border-b-black-300">
            {group.headers.map((header) => (
              <TableModule.Th
                key={header.id}
                header={header}
                align={header.id === "selection" ? "center" : "left"}
                disableUppercase
                disableResize
                className={FILE_TABLE_HEADER_CELL_CLASS}
              />
            ))}
          </TableModule.Tr>
        ))}
      </TableModule.THead>
      <TableModule.TBody>
        {table.getRowModel().rows.map((row) => {
          const isSelected = selected.has(row.id);
          const isOpen = row.original.isFolder && expanded.has(row.id);
          return (
            <React.Fragment key={row.id}>
            <TableModule.Tr
              rowHover
              transparent
              aria-selected={isSelected}
              // Keeps a Shift-click from selecting the rows' text.
              onMouseDown={(e) => {
                if (e.shiftKey) e.preventDefault();
              }}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button, [role='menu']")) return;
                if (e.shiftKey) {
                  const shown = table.getRowModel().rows.map((r) => r.original);
                  onSelectRange(rangeBetween(shown, rowKey, anchorRef.current, row.id));
                  return;
                }
                // A plain click and a Cmd/Ctrl-click both add or remove the row.
                toggleRow(row.original);
              }}
              className={cn(FILE_TABLE_ROW_CLASS, isSelected && FILE_TABLE_ROW_SELECTED_CLASS)}
            >
              {row.getVisibleCells().map((cell) => (
                <TableModule.Td
                  key={cell.id}
                  cell={cell}
                  className={cn(
                    FILE_TABLE_CELL_CLASS,
                    (cell.column.id === "selection" || cell.column.id === "actions") && "p-0",
                  )}
                />
              ))}
            </TableModule.Tr>
            {isOpen && <TrashFolderRows row={row.original} accountId={accountId} />}
            </React.Fragment>
          );
        })}
      </TableModule.TBody>
    </TrashTableFrame>
  );
}

/** Drive's card around a fixed-layout table with the Trash columns. */
function TrashTableFrame({ children, ...rest }: { children: React.ReactNode } & React.AriaAttributes) {
  return (
    <TableModule.TableWrapper className="rounded-[8px] border-grey-dark-100 bg-white dark:border-black-300 dark:bg-black-primary-bg">
      <TableModule.Table aria-label="Trash" className="w-full table-fixed border-collapse" style={{ borderSpacing: 0 }} {...rest}>
        <colgroup>
          {COLUMN_ORDER.map((id) => (
            <col key={id} style={COLUMN_PX[id] ? { width: `${COLUMN_PX[id]}px` } : undefined} />
          ))}
        </colgroup>
        {children}
      </TableModule.Table>
    </TableModule.TableWrapper>
  );
}

function TrashNameCell({ row, open, spacer, onToggleOpen }: { row: TrashRow; open: boolean; spacer: boolean; onToggleOpen: (row: TrashRow) => void }) {
  const type = row.isFolder ? undefined : getFileTypeFromExtension(row.name.includes(".") ? (row.name.split(".").pop() ?? null) : null);
  const { icon: Icon, color } = getFileIcon(type ?? undefined, row.isFolder);
  return (
    <div className="flex min-w-0 items-center">
      {/* A folder opens in place to show what it holds; files keep the same indent while a folder is in the list. */}
      {row.isFolder ? (
        <button
          type="button"
          onClick={() => onToggleOpen(row)}
          aria-expanded={open}
          aria-label={open ? `Close ${row.name}` : `Open ${row.name}`}
          className="mr-1 flex size-5 shrink-0 items-center justify-center rounded text-grey-60 transition-colors hover:text-grey-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50 dark:text-grey-dark-700 dark:hover:text-grey-dark-200"
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
      ) : spacer ? (
        <span aria-hidden data-testid="trash-name-spacer" className="mr-1 size-5 shrink-0" />
      ) : null}
      <Icon className={cn("mr-2 size-5 shrink-0", color)} />
      <MiddleTruncatedName name={row.name} className="text-grey-20 dark:text-grey-light-100" />
    </div>
  );
}

function TrashRowMenu({
  row,
  busy,
  onRestore,
  onDeleteForever,
}: {
  row: TrashRow;
  busy: boolean;
  onRestore: (row: TrashRow) => void;
  onDeleteForever: (row: TrashRow) => void;
}) {
  const items: ActionItem[] = [
    {
      icon: <RotateCcw className="size-4" />,
      itemTitle: restoreLabel(row),
      disabled: busy,
      onItemClick: () => onRestore(row),
    },
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: DELETE_FOREVER_BUTTON,
      variant: "destructive",
      disabled: busy || !row.canDeleteForever,
      tooltip: row.canDeleteForever ? undefined : NO_DELETE_REASON,
      onItemClick: () => onDeleteForever(row),
    },
  ];
  return (
    <div className="flex items-center justify-center">
      <TableActionMenu dropdownTitle="" items={items}>
        <Button variant="ghost" size="auto" aria-label={`More for ${row.name}`} className="h-6 w-6 p-0 text-grey-70">
          <MoreVertical className="size-4" />
        </Button>
      </TableActionMenu>
    </div>
  );
}

export function TrashSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading Trash">
      <TrashTableFrame aria-hidden>
        <TableModule.TBody>
          <FolderRowsSkeleton rows={6} orderedColumnIds={[...COLUMN_ORDER]} nameIndentPx={8} />
        </TableModule.TBody>
      </TrashTableFrame>
    </div>
  );
}

export function StateCard({ title, note, icon = false, action }: { title: string; note?: string; icon?: boolean; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-grey-80 px-4 py-16 text-center dark:border-[#2c2c2c]">
      {icon && (
        <span className="flex size-12 items-center justify-center rounded-full bg-grey-90 text-grey-50 dark:bg-white/5 dark:text-grey-dark-600">
          <Trash2 className="size-5" strokeWidth={1.6} />
        </span>
      )}
      <p className="text-base font-medium text-grey-10 dark:text-grey-light-100">{title}</p>
      {note && <p className="-mt-2 text-sm text-grey-50 dark:text-grey-dark-600">{note}</p>}
      {action}
    </div>
  );
}
