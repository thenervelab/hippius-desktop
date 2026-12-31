"use client";

import React from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import { Trash2 } from "lucide-react";

import { pickHistoryRowDisplay } from "@/app/(pages)/shares/shareRowDisplay";
import type { ShareHistoryEntry } from "@/app/lib/tauri/shareHistory";
import { useLatestRef } from "@/app/lib/hooks/useLatestRef";
import { formatRelative } from "@/app/lib/utils/timeRelative";
import { Icons } from "@/components/ui";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import {
  PANEL_TABLE,
  PANEL_TABLE_CELL,
  PANEL_TABLE_HEADING,
  PANEL_TABLE_ROW,
  PANEL_TABLE_WRAPPER,
} from "@/components/ui/panelTable";
import { Table, TableWrapper, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/utils/formatBytes";

import { HistoryStatusBadge } from "./LinkBadges";
import { RowActionMenu, type RowMenuAt } from "./LinkRowActions";
import ListPager from "./ListPager";
import { SHARES_PAGE_SIZE, sortingResetsPage, useListPage } from "./useListPage";

const META = "text-cell font-medium text-drive-text-muted";

const column = (className: string) => ({ headerClassName: className, cellClassName: className });
const COLUMN = {
  size: column("w-[84px]"),
  created: column("hidden w-[112px] @3xl:table-cell"),
  ended: column("w-[112px]"),
  actions: column("w-12 px-1"),
} as const;

const historyColumnHelper = createColumnHelper<ShareHistoryEntry>();

interface HistoryTableProps {
  rows: ShareHistoryEntry[];
  onRemove: (token: string) => void;
}

export default function HistoryTable({ rows, onRemove }: HistoryTableProps) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  // Removing the last entry on the last page steps back a page.
  const { view, setPage } = useListPage(rows.length);

  const latest = useLatestRef({ onRemove });
  // An entry's menu: its three dots, or the same menu at the pointer after a
  // right-click (`menuAt`).
  const menuFor = React.useCallback(
    (entry: ShareHistoryEntry, menuAt?: RowMenuAt) => (
      <RowActionMenu
        name={pickHistoryRowDisplay(entry.filename).text}
        menuAt={menuAt}
        items={[
          {
            icon: <Trash2 className="size-4" />,
            itemTitle: "Remove from history",
            onItemClick: () => latest.current.onRemove(entry.shareToken),
            variant: "destructive",
          },
        ]}
      />
    ),
    [latest],
  );
  const [rowMenu, setRowMenu] = React.useState<{ id: string; x: number; y: number } | null>(null);
  const closeRowMenu = React.useCallback(() => setRowMenu(null), []);
  const columns = React.useMemo(
    () => [
      historyColumnHelper.accessor((row) => row.filename ?? "", {
        id: "name",
        header: "Name",
        enableSorting: true,
        sortingFn: (a, b) =>
          pickHistoryRowDisplay(a.original.filename).text.localeCompare(
            pickHistoryRowDisplay(b.original.filename).text,
          ),
        cell: (info) => <HistoryNameCell entry={info.row.original} />,
      }),
      historyColumnHelper.accessor((row) => row.plaintextSize ?? -1, {
        id: "size",
        meta: COLUMN.size,
        header: "Size",
        enableSorting: true,
        cell: (info) => {
          const size = info.row.original.plaintextSize;
          return (
            <span className={META}>
              {size !== null ? formatBytes(size) : "—"}
            </span>
          );
        },
      }),
      historyColumnHelper.accessor((row) => Date.parse(row.createdAt), {
        id: "created",
        meta: COLUMN.created,
        header: "Created",
        enableSorting: true,
        cell: (info) => (
          <span className={META}>
            {formatRelative(info.row.original.createdAt)}
          </span>
        ),
      }),
      historyColumnHelper.accessor((row) => Date.parse(row.endedAt), {
        id: "endsAt",
        meta: COLUMN.ended,
        header: "Ended",
        enableSorting: true,
        cell: (info) => {
          const entry = info.row.original;
          return (
            <span className={META}>
              {formatRelative(entry.endedAt)}
            </span>
          );
        },
      }),
      historyColumnHelper.display({
        id: "actions",
        meta: COLUMN.actions,
        header: "",
        enableSorting: false,
        cell: ({ row }) => menuFor(row.original),
      }),
    ],
    [menuFor],
  );

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, pagination: { pageIndex: view.page - 1, pageSize: SHARES_PAGE_SIZE } },
    onSortingChange: sortingResetsPage(setSorting, setPage),
    // The history query polls, and a reset on every new data array would
    // bounce the user back to page 1 mid-browse.
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getRowId: (row) => row.shareToken,
  });

  return (
    <>
      <TableWrapper className={PANEL_TABLE_WRAPPER}>
        <Table className={cn(PANEL_TABLE, "table-fixed")} aria-label="History">
          <THead>
            {table.getHeaderGroups().map((hg) => (
              <Tr key={hg.id}>
                {hg.headers.map((h) => (
                  <Th key={h.id} header={h} className={PANEL_TABLE_HEADING} />
                ))}
              </Tr>
            ))}
          </THead>
          <TBody>
            {table.getRowModel().rows.map((row) => (
              <Tr
                key={row.id}
                className={PANEL_TABLE_ROW}
                onContextMenu={(e: React.MouseEvent) => {
                  if ((window.getSelection()?.toString().length ?? 0) > 0) return;
                  e.preventDefault();
                  setRowMenu({ id: row.id, x: e.clientX, y: e.clientY });
                }}
              >
                {row.getVisibleCells().map((cell) => (
                  <Td key={cell.id} cell={cell} className={PANEL_TABLE_CELL} />
                ))}
              </Tr>
            ))}
          </TBody>
        </Table>
      </TableWrapper>
      <ListPager view={view} total={rows.length} setPage={setPage} />
      {rowMenu
        ? (() => {
            const entry = rows.find((r) => r.shareToken === rowMenu.id);
            return entry ? menuFor(entry, { x: rowMenu.x, y: rowMenu.y, onClose: closeRowMenu }) : null;
          })()
        : null}
    </>
  );
}

function HistoryNameCell({ entry }: { entry: ShareHistoryEntry }) {
  const display = pickHistoryRowDisplay(entry.filename);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icons.Link className="size-3.5 shrink-0 text-drive-icon" />
      {display.isPlaceholder ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-cell text-drive-text-muted" title={display.text}>
            {display.text}
          </span>
          <HistoryStatusBadge reason={entry.endReason} />
        </div>
      ) : (
        <MiddleTruncatedName
          name={display.text}
          textClassName="text-cell text-drive-text-body"
          suffix={
            <span className="ml-1.5">
              <HistoryStatusBadge reason={entry.endReason} />
            </span>
          }
        />
      )}
    </div>
  );
}
