"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from "@tanstack/react-table";
import { RotateCcw, Trash2 } from "lucide-react";

import TableActionMenu, { type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import * as TableModule from "@/app/components/ui/alt-table";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import { Button } from "@/components/ui/button";
import Skeleton from "@/components/ui/skeleton";
import { RowMenuButton } from "@/components/page-sections/drive/files-table/rowCells";
import { NameCellExpander, NameCellRail } from "@/components/page-sections/drive/files-table/FolderRail";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_HEADER_CELL_CLASS,
  FILE_TABLE_META_COLOR,
  FILE_TABLE_META_TEXT_CLASS,
  FILE_TABLE_NAME_START_PX,
  FILE_TABLE_ROW_CLASS,
  FILE_TABLE_ROW_SELECTED_CLASS,
  FILE_TABLE_STRIPE_CLASS,
} from "@/components/page-sections/drive/files-table/fileTableStyles";
import { useLatestRef } from "@/app/lib/hooks/useLatestRef";
import { macosNameCmp } from "@/app/lib/utils/fileSort";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFileTypeFromExtension } from "@/app/lib/utils/getTileTypeFromExtension";
import { formatBytes } from "@/lib/utils/formatBytes";
import { formatDay } from "@/app/lib/utils/formatters/formatDate";
import { cn } from "@/lib/utils";
import type { TrashRow } from "@/app/lib/tauri/trash";
import {
  DELETE_FOREVER_BUTTON,
  daysUntilDeleted,
  deletedExact,
  deletedInLabel,
  locationOf,
} from "@/app/lib/trash/copy";
import { restoreLabel, rowKey, rowStatus, sizeLabel } from "./trashRows";
import TrashFolderRows from "./TrashFolderRows";
import { TRASH_COLUMNS, TRASH_COLUMN_ORDER, type TrashColumnId } from "./trashColumns";

export const NO_DELETE_REASON = "Only the drive's owner or a manager can delete forever.";

const HEADINGS: Record<TrashColumnId, string> = {
  name: "Name",
  location: "Location",
  size: "Size",
  deleted: "Deleted",
  purge: "Deleted in",
  row_actions: "",
};

/** The row's own buttons are not a column of their own: no line before them. */
const NO_LINE = "border-l-0";

const columnHelper = createColumnHelper<TrashRow>();

export type TrashTableProps = {
  accountId: string;
  /** Folders opened to see what they hold, by `rowKey`. */
  expanded: ReadonlySet<string>;
  onToggleExpanded: (row: TrashRow) => void;
  rows: TrashRow[];
  retention: number;
  selected: ReadonlySet<string>;
  busy: boolean;
  /** The selection becomes exactly these rows (a click, a Shift-click). */
  onSelect: (rows: TrashRow[]) => void;
  /** Cmd or Ctrl and a click: the row goes in or out of the selection. */
  onToggle: (row: TrashRow) => void;
  onRestore: (row: TrashRow) => void;
  onDeleteForever: (row: TrashRow) => void;
  /** A right-click on a row, at the pointer, in viewport coordinates. */
  onRowMenu?: (row: TrashRow, at: { x: number; y: number }) => void;
};

/**
 * The Trash list as Drive web draws it, in the desktop files table's look
 * (heading, 26px striped rows, column lines). Rows are picked as files are,
 * without boxes: a click picks one, Cmd or Ctrl adds or takes away, Shift
 * takes the rows in between. The chevron rail before the names is only there
 * while a folder is listed.
 */
export function TrashTable({
  accountId,
  expanded,
  onToggleExpanded,
  rows,
  retention,
  selected,
  busy,
  onSelect,
  onToggle,
  onRestore,
  onDeleteForever,
  onRowMenu,
}: TrashTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  // Shift-click extends from the last row clicked without Shift, over the
  // rows in the order they are shown, as on Drive.
  const anchorRef = useRef<string | null>(null);
  // The row the arrow keys are on.
  const cursorRef = useRef<string | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const showRail = rows.some((r) => r.isFolder);

  const latest = useLatestRef({ busy, expanded, showRail, retention, onToggleExpanded, onRestore, onDeleteForever });
  const columns = useMemo(
    () => [
      columnHelper.accessor("name", {
        id: "name",
        header: HEADINGS.name,
        sortingFn: (a, b, id) => macosNameCmp(a.getValue<string>(id), b.getValue<string>(id)),
        cell: ({ row }) => {
          const { showRail, expanded, onToggleExpanded, busy } = latest.current;
          return (
            <TrashNameCell
              row={row.original}
              showRail={showRail}
              open={expanded.has(rowKey(row.original))}
              busy={busy}
              onToggleOpen={onToggleExpanded}
            />
          );
        },
      }),
      columnHelper.accessor((r) => locationOf(r.driveName, r.parentPath), {
        id: "location",
        header: HEADINGS.location,
        enableSorting: false,
        cell: ({ getValue }) => (
          <div className={FILE_TABLE_META_TEXT_CLASS} title={getValue()}>
            {getValue()}
          </div>
        ),
      }),
      columnHelper.accessor("totalBytes", {
        id: "size",
        header: HEADINGS.size,
        cell: ({ row }) => <div className={FILE_TABLE_META_TEXT_CLASS}>{sizeLabel(row.original, formatBytes)}</div>,
      }),
      columnHelper.accessor("trashedAt", {
        id: "deleted",
        header: HEADINGS.deleted,
        // The day, in the app's one date style; the time is in its title.
        cell: ({ row }) => (
          <div className={FILE_TABLE_META_TEXT_CLASS} title={deletedExact(row.original.trashedAt)}>
            {row.original.trashedAt ? formatDay(row.original.trashedAt) : "—"}
          </div>
        ),
      }),
      columnHelper.display({
        id: "purge",
        header: HEADINGS.purge,
        cell: ({ row }) => {
          const exact = `Moved to Trash ${deletedExact(row.original.trashedAt)}`;
          return (
            <div className={FILE_TABLE_META_TEXT_CLASS} title={exact}>
              {deletedInLabel(daysUntilDeleted(row.original, latest.current.retention))}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: "row_actions",
        header: "",
        cell: ({ row }) => {
          const { busy, onRestore, onDeleteForever } = latest.current;
          return <TrashRowActions row={row.original} busy={busy} onRestore={onRestore} onDeleteForever={onDeleteForever} />;
        },
      }),
    ],
    [latest],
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

  const pick = useCallback(
    (e: React.MouseEvent, row: TrashRow) => {
      const key = rowKey(row);
      cursorRef.current = key;
      if (e.shiftKey) {
        const shown = table.getRowModel().rows.map((r) => r.original);
        onSelect(rangeBetween(shown, rowKey, anchorRef.current ?? key, key));
        return;
      }
      anchorRef.current = key;
      if (e.metaKey || e.ctrlKey) onToggle(row);
      else onSelect([row]);
    },
    [onSelect, onToggle, table],
  );

  // Up and Down move the selection over the rows in the order they are
  // shown, Shift extends it from the anchor, Home and End go to the ends, as
  // in the Drive's lists. The row moved to takes focus and its ring.
  const latestPick = useLatestRef({ busy, selected, onSelect, table });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      const step = trashKeyStep(event.key);
      if (step === 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      const { busy, selected, onSelect, table } = latestPick.current;
      if (busy) return;
      const shown = table.getRowModel().rows.map((r) => r.original);
      if (shown.length === 0) return;
      const order = shown.map(rowKey);
      const from = [cursorRef.current, anchorRef.current].find((k) => k && selected.has(k)) ?? null;
      const next = nextTrashKey(order, from, step);
      if (!next) return;
      event.preventDefault();
      cursorRef.current = next;
      if (event.shiftKey) {
        onSelect(rangeBetween(shown, rowKey, anchorRef.current ?? next, next));
        anchorRef.current ??= next;
      } else {
        anchorRef.current = next;
        onSelect(shown.filter((r) => rowKey(r) === next));
      }
      const tr = areaRef.current?.querySelector<HTMLElement>(`tr[data-row-key="${CSS.escape(next)}"]`);
      areaRef.current?.setAttribute("data-row-keys", "");
      tr?.focus({ preventScroll: true });
      tr?.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [latestPick]);

  return (
    <TrashTableFrame label="Trash" areaRef={areaRef}>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <TableModule.Th
                key={header.id}
                header={header}
                align="left"
                disableUppercase
                disableResize
                sortIcon="rotating"
                activeSortClassName="text-drive-text"
                aria-label={header.id === "row_actions" ? "Actions" : undefined}
                // Over the icons, past the rail when there is one.
                style={header.id === "name" ? { paddingLeft: showRail ? FILE_TABLE_NAME_START_PX : undefined } : undefined}
                className={cn(
                  FILE_TABLE_HEADER_CELL_CLASS,
                  "hover:bg-drive-surface hover:text-drive-text-muted",
                  TRASH_COLUMNS[header.id as TrashColumnId].cell,
                  header.id === "row_actions" && NO_LINE,
                )}
              />
            ))}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map((row) => {
          const isSelected = selected.has(row.id);
          const isOpen = row.original.isFolder && expanded.has(row.id);
          return (
            <React.Fragment key={row.id}>
              <tr
                aria-selected={isSelected}
                data-testid="trash-row"
                data-row-key={row.id}
                tabIndex={-1}
                onContextMenu={(e) => {
                  if (!onRowMenu) return;
                  e.preventDefault();
                  cursorRef.current = row.id;
                  onRowMenu(row.original, { x: e.clientX, y: e.clientY });
                }}
                // Keeps a Shift-click from selecting the rows' text.
                onMouseDown={(e) => {
                  if (e.shiftKey) e.preventDefault();
                }}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest("button, a, [role='button'], [role='menu']")) return;
                  pick(e, row.original);
                }}
                className={cn(FILE_TABLE_ROW_CLASS, "cursor-default", isSelected && FILE_TABLE_ROW_SELECTED_CLASS)}
              >
                {row.getVisibleCells().map((cell) => (
                  <TableModule.Td
                    key={cell.id}
                    cell={cell}
                    className={cn(
                      FILE_TABLE_CELL_CLASS,
                      TRASH_COLUMNS[cell.column.id as TrashColumnId].cell,
                      (cell.column.id === "name" || cell.column.id === "row_actions") && "p-0",
                      cell.column.id === "row_actions" && NO_LINE,
                    )}
                  />
                ))}
              </tr>
              {isOpen && <TrashFolderRows row={row.original} accountId={accountId} />}
            </React.Fragment>
          );
        })}
      </tbody>
    </TrashTableFrame>
  );
}

/** The files table's frame (its insets and column lines) with Trash's columns. */
function TrashTableFrame({
  children,
  label,
  areaRef,
}: {
  children: React.ReactNode;
  label?: string;
  areaRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={areaRef}
      data-files-table
      className="w-full pb-[5px] pl-[7px] pr-[9px] @container"
      // The arrow keys' ring shows only while the keys are in use.
      onPointerDown={(e) => e.currentTarget.removeAttribute("data-row-keys")}
    >
      <table
        role={label ? "grid" : undefined}
        aria-multiselectable={label ? true : undefined}
        aria-label={label}
        className="w-full table-fixed border-separate border-spacing-0 whitespace-nowrap"
      >
        <colgroup>
          {TRASH_COLUMN_ORDER.map((id) => (
            <col key={id} className={TRASH_COLUMNS[id].col || undefined} />
          ))}
        </colgroup>
        {children}
      </table>
    </div>
  );
}

function TrashNameCell({
  row,
  open,
  showRail,
  busy,
  onToggleOpen,
}: {
  row: TrashRow;
  open: boolean;
  showRail: boolean;
  busy: boolean;
  onToggleOpen: (row: TrashRow) => void;
}) {
  const type = row.isFolder ? undefined : getFileTypeFromExtension(row.name.includes(".") ? (row.name.split(".").pop() ?? null) : null);
  const { icon: Icon, color } = getFileIcon(type ?? undefined, row.isFolder);
  const status = rowStatus(row);
  // `flex-1`: the name measures the room it has, so its box must be the
  // cell's, not the name's own width.
  const content = (
    <div className="flex min-w-0 flex-1 items-center">
      <Icon aria-hidden className={cn("mr-2 size-4 shrink-0", color)} />
      <MiddleTruncatedName
        name={row.name}
        className="text-body-04 text-drive-text-body"
        suffix={status ? <span className={cn("ml-2 text-body-04", FILE_TABLE_META_COLOR)}>{status}</span> : undefined}
      />
    </div>
  );
  // No folder listed, no rail: the names start where the heading does.
  if (!showRail) return <div className="flex h-[26px] min-w-0 items-center px-2">{content}</div>;
  // The files table's rail: the chevron's slot from the cell's edge, the icon
  // at `FILE_TABLE_NAME_START_PX`, under the heading's label.
  return (
    <NameCellRail
      rail={
        <NameCellExpander
          isFolder={row.isFolder}
          name={row.name}
          expanded={open}
          interactive={!busy}
          onToggle={() => onToggleOpen(row)}
        />
      }
    >
      {content}
    </NameCellRail>
  );
}

/**
 * Delete forever and Restore, as Drive web has them on every row; Restore is
 * always last, so it stays in one column whether or not Delete forever is
 * offered. In a narrow panel the two are the row's menu instead.
 */
function TrashRowActions({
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
    <>
      <div className="hidden h-[26px] items-center justify-end gap-1.5 pr-1 @[44rem]:flex">
        {row.canDeleteForever ? (
          <Button
            variant="destructiveSoft"
            size="mini"
            className={ROW_BUTTON}
            disabled={busy}
            aria-haspopup="dialog"
            aria-label={`Delete ${row.name} forever`}
            onClick={() => onDeleteForever(row)}
          >
            {DELETE_FOREVER_BUTTON}
          </Button>
        ) : null}
        <Button
          variant="soft"
          size="mini"
          className={ROW_BUTTON}
          disabled={busy}
          aria-label={`${restoreLabel(row)} ${row.name}`}
          onClick={() => onRestore(row)}
        >
          {restoreLabel(row)}
        </Button>
      </div>
      <div className="flex h-[26px] items-center justify-center @[44rem]:hidden">
        <TableActionMenu dropdownTitle="" items={items}>
          <RowMenuButton name={row.name} />
        </TableActionMenu>
      </div>
    </>
  );
}

/** Drive's mini row buttons, cut to fit a 26px row. */
const ROW_BUTTON = "h-5 rounded-[5px] px-2 text-[11px] leading-none";

/**
 * Trash while its list is read: the real headings over rows of bars in the
 * columns' places, so the rows never sit where the headings will be.
 */
export function TrashSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading Trash">
      <TrashTableFrame>
        <thead aria-hidden>
          <tr>
            {TRASH_COLUMN_ORDER.map((id) => (
              <th
                key={id}
                className={cn(
                  FILE_TABLE_HEADER_CELL_CLASS,
                  "text-left",
                  TRASH_COLUMNS[id].cell,
                  id === "row_actions" && NO_LINE,
                )}
              >
                {HEADINGS[id]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody aria-hidden>
          {Array.from({ length: 6 }).map((_, i) => (
            <tr key={i} className={cn("border-b-0", FILE_TABLE_STRIPE_CLASS)}>
              {TRASH_COLUMN_ORDER.map((id) => (
                <td
                  key={id}
                  className={cn(FILE_TABLE_CELL_CLASS, TRASH_COLUMNS[id].cell, id === "row_actions" && NO_LINE)}
                >
                  {id === "row_actions" ? null : (
                    <Skeleton
                      height="0.5rem"
                      width={id === "name" ? "40%" : "60%"}
                      className="animate-pulse rounded-full bg-drive-skeleton"
                    />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </TrashTableFrame>
    </div>
  );
}

export function StateCard({ title, note, icon = false, action }: { title: string; note?: string; icon?: boolean; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      {icon && (
        <span className="flex size-10 items-center justify-center rounded-full bg-drive-accent/10 text-drive-accent-link">
          <Trash2 className="size-5" strokeWidth={1.6} aria-hidden />
        </span>
      )}
      <p className="text-body-03 text-drive-text">{title}</p>
      {note && <p className="-mt-2 text-body-04 text-drive-text-muted">{note}</p>}
      {action}
    </div>
  );
}

/** How far a key moves the Trash selection: 0 for a key that does not. */
export function trashKeyStep(key: string): number {
  switch (key) {
    case "ArrowDown":
      return 1;
    case "ArrowUp":
      return -1;
    case "Home":
      return -Infinity;
    case "End":
      return Infinity;
    default:
      return 0;
  }
}

/**
 * Pure: the row a step lands on, from `from` over `order`. With no row to
 * start from, Down and Home land on the first row and Up and End on the last.
 */
export function nextTrashKey(order: readonly string[], from: string | null, step: number): string | null {
  if (order.length === 0 || step === 0) return null;
  const at = from ? order.indexOf(from) : -1;
  if (step === -Infinity) return order[0];
  if (step === Infinity) return order[order.length - 1];
  if (at < 0) return step > 0 ? order[0] : order[order.length - 1];
  return order[Math.min(order.length - 1, Math.max(0, at + step))];
}
