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
import { formatRelative } from "@/app/lib/utils/timeRelative";
import { Icons } from "@/components/ui";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import { Table, TableWrapper, THead, TBody, Tr, Th, Td } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/utils/formatBytes";

import { HistoryStatusBadge, historyEndedPhrase } from "./LinkBadges";
import { RowActionMenu } from "./LinkRowActions";
import ListPager from "./ListPager";
import { SHARES_PAGE_SIZE, sortingResetsPage, useListPage } from "./useListPage";

const historyColumnHelper = createColumnHelper<ShareHistoryEntry>();

interface HistoryTableProps {
  rows: ShareHistoryEntry[];
  onRemove: (token: string) => void;
}

export default function HistoryTable({ rows, onRemove }: HistoryTableProps) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  // Removing the last entry on the last page steps back a page.
  const { view, setPage } = useListPage(rows.length);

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
        header: "Size",
        enableSorting: true,
        cell: (info) => {
          const size = info.row.original.plaintextSize;
          return (
            <span className="font-medium text-grey-20 dark:text-grey-dark-200">
              {size !== null ? formatBytes(size) : "—"}
            </span>
          );
        },
      }),
      historyColumnHelper.accessor((row) => Date.parse(row.createdAt), {
        id: "created",
        header: "Created",
        enableSorting: true,
        cell: (info) => (
          <span className="font-medium text-grey-20 dark:text-grey-dark-200">
            {formatRelative(info.row.original.createdAt)}
          </span>
        ),
      }),
      historyColumnHelper.accessor((row) => Date.parse(row.endedAt), {
        id: "endsAt",
        header: "Ended",
        enableSorting: true,
        cell: (info) => {
          const entry = info.row.original;
          return (
            <span className="font-medium text-grey-20 dark:text-grey-dark-200">
              {historyEndedPhrase(entry.endReason)} {formatRelative(entry.endedAt)}
            </span>
          );
        },
      }),
      historyColumnHelper.display({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <RowActionMenu
            items={[
              {
                icon: <Trash2 className="size-4" />,
                itemTitle: "Remove from history",
                onItemClick: () => onRemove(row.original.shareToken),
                variant: "destructive",
              },
            ]}
          />
        ),
      }),
    ],
    [onRemove],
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
    <TableWrapper className="border-0 shadow-none bg-transparent dark:bg-transparent dark:border-0 dark:shadow-none rounded-none">
      <div className="overflow-x-auto custom-scrollbar-thin">
        <Table className="min-w-[400px]">
          <THead>
            {table.getHeaderGroups().map((hg) => (
              <Tr key={hg.id}>
                {hg.headers.map((h) => (
                  <Th
                    key={h.id}
                    header={h}
                    className="bg-white dark:!bg-[#111111] !border-[#E3E3E3] dark:!border-[#313131]"
                    activeSortClassName="text-grey-10 dark:text-grey-light-100"
                  />
                ))}
              </Tr>
            ))}
          </THead>
          <TBody>
            {table.getRowModel().rows.map((row, position) => (
              <Tr key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <Td
                    key={cell.id}
                    cell={cell}
                    className={cn(
                      "!border-[#E3E3E3] dark:!border-[#313131]",
                      position % 2 === 0
                        ? "bg-[#fbfbfb] dark:bg-[#161616]"
                        : "bg-[#f5f5f5] dark:bg-[#1e1e1e]",
                    )}
                  />
                ))}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
      <ListPager view={view} total={rows.length} setPage={setPage} />
    </TableWrapper>
  );
}

function HistoryNameCell({ entry }: { entry: ShareHistoryEntry }) {
  const display = pickHistoryRowDisplay(entry.filename);
  return (
    <div className="flex items-center gap-2 min-w-0 max-w-[260px]">
      <Icons.Link className="size-3.5 shrink-0 text-grey-40 dark:text-grey-dark-600" />
      {display.isPlaceholder ? (
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs italic text-grey-50 dark:text-grey-dark-600 truncate" title={display.text}>
            {display.text}
          </span>
          <HistoryStatusBadge reason={entry.endReason} />
        </div>
      ) : (
        <MiddleTruncatedName
          name={display.text}
          textClassName="text-xs font-medium text-grey-20 dark:text-grey-dark-200"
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
