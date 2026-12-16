"use client";

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Download } from "lucide-react";
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";

import {
  MiniPaginationControl,
  Pagination,
  SkeletonTableRow,
  TBody,
  THead,
  Table,
  TableWrapper,
  Td,
  Th,
  Tr,
} from "@/components/ui/table";
import { CopyableCell } from "@/components/ui/alt-table";
import { Button } from "@/components/ui/button";
import NoEntriesFound from "@/components/ui/NoEntriesFound";

import {
  useUserReferrals,
  type ReferralEvent,
} from "@/lib/hooks/api/useUserReferrals";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";
import { cn } from "@/lib/utils";

/* "Referral History" table: the Th/Td primitives on the Drive web surface tokens,
 * SkeletonTableRow on load, NoEntriesFound when empty, and the
 * MiniPaginationControl-in-header / full-Pagination-below pair. */

const columnHelper = createColumnHelper<ReferralEvent>();
const DEFAULT_PAGE_SIZE = 10;

const HEADERS = ["USER ID", "CREDIT EARNED", "DATE CREATED", "INVOICE"];
const SKELETON_WIDTHS = ["70%", "100px", "120px", "100px"];
const MIN_W = "min-w-[680px]";

interface ReferralHistoryTableProps {
  headerPortalTarget?: HTMLElement | null;
  devData?: ReferralEvent[];
  isRefreshing?: boolean;
}

const ReferralHistoryTable: React.FC<ReferralHistoryTableProps> = ({
  headerPortalTarget,
  devData,
  isRefreshing = false,
}) => {
  const { data: realData, isPending: realIsPending, isError } =
    useUserReferrals();

  /* devData (from the page-level Dev Tools panel) overrides the live
   * hook so we can stress-test the layout with N rows without touching
   * chain state. */
  const data = devData
    ? {
        referralHistory: devData,
        totalReferrals: devData.length,
        totalRewards: "0",
        referralCodes: [],
      }
    : realData;
  const isPending = devData ? false : realIsPending || isRefreshing;

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const allRows = data?.referralHistory || [];
  const totalCount = allRows.length;
  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(totalCount / pageSize)),
    [totalCount, pageSize],
  );
  const pageData = useMemo(
    () => allRows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [allRows, currentPage, pageSize],
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("address", {
        header: "USER ID",
        cell: (info) => (
          <CopyableCell
            copyAbleText={info.getValue()}
            title="Copy User ID"
            toastMessage="User ID Copied Successfully!"
            textColor="text-drive-text-menu"
            isTable
          />
        ),
        meta: {
          headerClassName: "min-w-[200px]",
          cellClassName: "min-w-[200px]",
        },
      }),
      columnHelper.accessor("reward", {
        header: "CREDIT EARNED",
        cell: (info) => (
          <span className="font-medium text-drive-text-menu">
            {info.getValue()}
          </span>
        ),
        meta: {
          headerClassName: "w-[140px]",
          cellClassName: "w-[140px]",
        },
      }),
      columnHelper.accessor("date", {
        header: "DATE CREATED",
        cell: (d) => {
          const raw = d.getValue();
          const parsed = new Date(raw);
          const formatted = !isNaN(parsed.getTime()) ? formatDate(parsed) : raw;
          return (
            <span className="font-medium text-drive-text-stat">
              {formatted}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: "invoice",
        header: "INVOICE",
        cell: () => (
          <Button
            variant="accent"
            size="mini"
            className="gap-1.5"
          >
            <Download className="size-3.5" />
            Download
          </Button>
        ),
        meta: {
          headerClassName: "w-[140px]",
          cellClassName: "w-[140px]",
        },
      }),
    ],
    [],
  );

  const table = useReactTable({
    data: pageData,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  if (isPending) {
    return (
      <TableWrapper className="border-0 shadow-none bg-transparent rounded-none">
        <div className="overflow-x-auto custom-scrollbar-thin">
          <Table className={MIN_W}>
            <THead>
              <Tr>
                {HEADERS.map((h) => (
                  <th
                    key={h}
                    className="h-[var(--table-row-height,36px)] border-b border-drive-border bg-drive-raised px-[var(--table-cell-padding-x,10px)] py-0 text-left text-[length:var(--table-header-font-size,10px)] font-semibold uppercase text-drive-text-subtle"
                  >
                    {h}
                  </th>
                ))}
              </Tr>
            </THead>
            <TBody>
              <SkeletonTableRow
                rows={DEFAULT_PAGE_SIZE}
                columns={HEADERS.length}
                columnWidths={SKELETON_WIDTHS}
                showBorders={false}
              />
            </TBody>
          </Table>
        </div>
      </TableWrapper>
    );
  }

  if (isError && !data) {
    return (
      <div className="p-3">
        <NoEntriesFound
          title="Failed to load"
          description="Referral history is temporarily unavailable."
          cardView={false}
          className="p-6 sm:p-10 rounded-[8px]"
        />
      </div>
    );
  }

  if (totalCount === 0) {
    return (
      <div className="p-3">
        <NoEntriesFound
          title="No referrals yet"
          description="You have not made any referrals yet."
          cardView={false}
          className="p-6 sm:p-10 rounded-[8px]"
        />
      </div>
    );
  }

  const showPagination = totalCount > DEFAULT_PAGE_SIZE;

  const miniPaginationEl = showPagination ? (
    <MiniPaginationControl
      currentPage={currentPage}
      totalPages={totalPages}
      pageSize={pageSize}
      totalCount={totalCount}
      onPrev={() => setCurrentPage((p) => Math.max(1, p - 1))}
      onNext={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
    />
  ) : null;

  return (
    <>
      {headerPortalTarget && miniPaginationEl
        ? createPortal(miniPaginationEl, headerPortalTarget)
        : null}

      <TableWrapper className="border-0 shadow-none bg-transparent rounded-none">
        <div className="overflow-x-auto custom-scrollbar-thin">
          <Table className={MIN_W}>
            <THead>
              {table.getHeaderGroups().map((headerGroup) => (
                <Tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <Th
                      key={header.id}
                      header={header}
                      className="border-r-0 bg-drive-raised"
                    />
                  ))}
                </Tr>
              ))}
            </THead>
            <TBody>
              {table.getRowModel().rows.map((row) => (
                <Tr key={row.id} rowHover className="bg-drive-surface">
                  {row.getVisibleCells().map((cell) => (
                    <Td
                      key={cell.id}
                      cell={cell}
                      className="border-r-0"
                    />
                  ))}
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      </TableWrapper>

      {showPagination && (
        <div className="px-3 pb-3 mt-3">
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            setPage={setCurrentPage}
            totalCount={totalCount}
            pageSize={pageSize}
            setPageSize={setPageSize}
          />
        </div>
      )}
    </>
  );
};

export default ReferralHistoryTable;
