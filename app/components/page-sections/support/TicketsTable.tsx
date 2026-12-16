"use client";

import React, { useMemo } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  Table,
  TableWrapper,
  THead,
  TBody,
  Tr,
  Th,
  Td,
  SkeletonTableRow,
} from "@/components/ui/table";
import NoEntriesFound from "@/components/ui/NoEntriesFound";
import StatusBadge from "./StatusBadge";
import CategoryBadge from "./CategoryBadge";
import PriorityBadge from "./PriorityBadge";
import { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import Menu, { type MenuItem } from "@/components/ui/Menu";
import IconButton from "@/components/ui/IconButton";
import { Button } from "@/components/ui/button";
import { Eye, TickSquare, EllipsisVertical } from "../../ui/icons";

const HEADERS = ["Subject", "Status", "Category", "Priority", "Date created", ""];
const SKEL_WIDTHS = ["220px", "80px", "140px", "60px", "120px", "20px"];
const MIN_W = "min-w-[640px] sm:min-w-[820px]";

const statusOrder: { [key: string]: number } = {
  open: 0,
  pending: 1,
  in_progress: 1,
  resolved: 2,
  closed: 3,
};

const formatDate = (dateString: string): string => {
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return "—";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "pm" : "am";
  hours = hours % 12 || 12;
  return `${dd}/${mm}/${yy} ${hours}:${minutes}${ampm}`;
};

const col = createColumnHelper<SupportTicket>();

interface TicketsTableProps {
  data?: SupportTicket[];
  isLoading?: boolean;
  isError?: boolean;
  isRefreshing?: boolean;
  onViewMessages?: (ticket: SupportTicket) => void;
  onCloseTicket?: (ticket: SupportTicket) => void;
  /** The rows are what a search found, so none means no match. */
  isSearching?: boolean;
  /** Click handler for the "+ New ticket" CTA inside the empty state. */
  onCreateTicket?: () => void;
  /** Reads the tickets again after a failed load. */
  onRetry?: () => void;
}

// Skeleton row count while the all-tickets request is in flight. Used
// only for the loading state; the real list renders every ticket the
// backend returns (the support page issues a single un-paginated
// fetch — see ALL_TICKETS_LIMIT in support/index.tsx).
const LOADING_SKELETON_ROWS = 8;

const TicketsTable: React.FC<TicketsTableProps> = ({
  data = [],
  isLoading = false,
  isError = false,
  isRefreshing = false,
  onViewMessages,
  onCloseTicket,
  onCreateTicket,
  onRetry,
  isSearching = false,
}) => {
  const columns = useMemo(
    () => [
      col.accessor("subject", {
        header: "Subject",
        enableSorting: false,
        // Takes what the other columns leave and cuts a long subject there:
        // sized by its words, it pushed the date and the row's menu off the
        // edge.
        meta: { cellClassName: "w-full max-w-0" },
        cell: ({ getValue, row }) => {
          const subject = getValue();
          const ticket = row.original;
          return (
            <button
              type="button"
              onClick={() => onViewMessages?.(ticket)}
              title={subject}
              className="block w-full truncate rounded-[4px] text-left text-body-03 text-drive-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
            >
              {subject}
            </button>
          );
        },
      }),
      col.accessor("status", {
        header: "Status",
        enableSorting: true,
        sortingFn: (a, b, colId) => {
          const av = a.getValue(colId) as string;
          const bv = b.getValue(colId) as string;
          return (
            (statusOrder[av?.toLowerCase()] ?? 999) -
            (statusOrder[bv?.toLowerCase()] ?? 999)
          );
        },
        cell: (d) => <StatusBadge status={d.getValue()} />,
      }),
      col.accessor("category", {
        header: "Category",
        enableSorting: false,
        cell: (d) => <CategoryBadge category={d.getValue()} />,
      }),
      col.display({
        id: "priority",
        header: "Priority",
        enableSorting: false,
        cell: ({ row }) => (
          <PriorityBadge priority={row.original.priority || "normal"} />
        ),
      }),
      col.accessor("created_at", {
        header: "Date created",
        enableSorting: true,
        cell: (d) => (
          <span className="font-mono text-body-04 text-drive-text-body">
            {formatDate(d.getValue())}
          </span>
        ),
      }),
      col.display({
        id: "actions",
        header: "",
        // Pin the trailing action column to a tight, icon-sized width so
        // the table's auto-layout stops giving it an equal share. The
        // Th/Td primitives read meta.headerClassName / meta.cellClassName
        // and apply them to the rendered cells (see app/components/ui/table/Th.tsx).
        meta: {
          headerClassName: "w-[44px]",
          cellClassName: "w-[44px]",
        },
        cell: ({ row }) => {
          const ticket = row.original;
          const items: MenuItem[] = [];
          if (onViewMessages) {
            items.push({
              icon: <Eye className="size-4" />,
              label: "View Messages",
              onSelect: () => onViewMessages(ticket),
            });
          }
          if (onCloseTicket && ticket.status !== "closed") {
            items.push({
              icon: <TickSquare className="size-4" />,
              label: "Close Ticket",
              onSelect: () => onCloseTicket(ticket),
            });
          }
          if (items.length === 0) return null;
          return (
            <div className="flex justify-center">
              <Menu label="Ticket Options" items={items}>
                <IconButton
                  label={`Open actions for ${ticket.subject}`}
                  size="xs"
                >
                  <EllipsisVertical />
                </IconButton>
              </Menu>
            </div>
          );
        },
      }),
    ],
    [onViewMessages, onCloseTicket],
  );

  const table = useReactTable({
    columns,
    data: data || [],
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // ── Error state ────────────────────────────────────────────────────────
  if (isError) {
    return (
      <TableWrapper className="shadow-bevel">
        <div
          role="alert"
          className="flex h-[21.875rem] w-full flex-col items-center justify-center gap-3 p-6 text-center"
        >
          <p className="text-body-02 text-drive-text">
            Couldn&apos;t load your tickets
          </p>
          <p className="max-w-[20rem] text-body-03 text-drive-text-muted">
            Something went wrong while loading your support tickets. Check your
            connection and try again.
          </p>
          {onRetry ? (
            <Button
              variant="secondary"
              size="compact"
              onClick={onRetry}
              disabled={isRefreshing}
            >
              Try again
            </Button>
          ) : null}
        </div>
      </TableWrapper>
    );
  }

  // ── Loading / refreshing state ─────────────────────────────────────────
  if (isLoading || isRefreshing) {
    return (
      <TableWrapper className="shadow-bevel">
        <div className="overflow-x-auto custom-scrollbar-thin">
          <Table className={MIN_W}>
            <THead>
              <Tr>
                {HEADERS.map((h, i) => (
                  <th
                    key={`${h}-${i}`}
                    className="h-[var(--table-row-height,36px)] border-b border-drive-border bg-drive-raised px-[var(--table-cell-padding-x,10px)] py-0 text-left text-[length:var(--table-header-font-size,10px)] font-semibold uppercase text-drive-text-subtle"
                  >
                    {h}
                  </th>
                ))}
              </Tr>
            </THead>
            <TBody>
              <SkeletonTableRow
                rows={LOADING_SKELETON_ROWS}
                columns={HEADERS.length}
                columnWidths={SKEL_WIDTHS}
                showBorders={false}
              />
            </TBody>
          </Table>
        </div>
      </TableWrapper>
    );
  }

  // ── Empty state ────────────────────────────────────────────────────────
  if (!data || data.length === 0) {
    if (isSearching) {
      return (
        <TableWrapper className="shadow-bevel">
          <p className="px-6 py-14 text-center text-body-02 text-drive-text">No tickets match your search</p>
        </TableWrapper>
      );
    }
    return (
      <NoEntriesFound
        title="No support tickets yet"
        description="Write to our team and we will reply here as soon as possible."
        buttonText="+ New ticket"
        onButtonClick={onCreateTicket}
        cardView={false}
        className="p-4 sm:p-8"
      />
    );
  }

  // ── Loaded ─────────────────────────────────────────────────────────────
  return (
    <TableWrapper className="shadow-bevel">
      <div className="overflow-x-auto custom-scrollbar-thin">
        <Table className={MIN_W}>
          <THead>
            {table.getHeaderGroups().map((hg) => (
              <Tr key={hg.id}>
                {hg.headers.map((h) => (
                  <Th
                    key={h.id}
                    header={h}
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
  );
};

export default TicketsTable;
