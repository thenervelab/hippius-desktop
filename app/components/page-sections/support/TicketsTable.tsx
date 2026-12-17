"use client";

import React, { useMemo } from "react";
import { CloudOff, MessageSquare } from "lucide-react";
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
import {
  PANEL_TABLE,
  PANEL_TABLE_CELL,
  PANEL_TABLE_HEADING,
  PANEL_TABLE_ROW,
  PANEL_TABLE_WRAPPER,
} from "@/components/ui/panelTable";
import PanelState from "@/components/ui/PanelState";
import StatusBadge from "./StatusBadge";
import CategoryBadge from "./CategoryBadge";
import PriorityBadge from "./PriorityBadge";
import { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import { useLatestRef } from "@/app/lib/hooks/useLatestRef";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";
import Menu, { type MenuItem } from "@/components/ui/Menu";
import { RowMenuButton } from "@/components/page-sections/drive/files-table/rowCells";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Eye, TickSquare } from "../../ui/icons";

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

const col = createColumnHelper<SupportTicket>();

interface TicketsTableProps {
  data?: SupportTicket[];
  isLoading?: boolean;
  isError?: boolean;
  isRefreshing?: boolean;
  onViewMessages?: (ticket: SupportTicket) => void;
  onCloseTicket?: (ticket: SupportTicket) => void;
  /** The ticket open beside the list, marked in it. */
  openTicketId?: number | null;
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
  openTicketId = null,
}) => {
  const latest = useLatestRef({ onViewMessages, onCloseTicket });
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
              onClick={() => latest.current.onViewMessages?.(ticket)}
              title={subject}
              className="block w-full truncate rounded-[4px] text-left text-body-04 text-drive-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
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
        meta: { headerClassName: "w-[92px]" },
        enableSorting: false,
        cell: ({ row }) => (
          <PriorityBadge priority={row.original.priority || "normal"} />
        ),
      }),
      col.accessor("created_at", {
        header: "Date created",
        enableSorting: true,
        cell: (d) => (
          <span className="whitespace-nowrap text-body-04 text-drive-text-muted">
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
          const { onViewMessages, onCloseTicket } = latest.current;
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
                <RowMenuButton name={ticket.subject} />
              </Menu>
            </div>
          );
        },
      }),
    ],
    [latest],
  );

  const table = useReactTable({
    columns,
    data: data || [],
    // Beside an open conversation there is room for the subject and the status.
    state: {
      columnVisibility: openTicketId === null ? {} : { category: false, priority: false, created_at: false },
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  // ── Error state ────────────────────────────────────────────────────────
  if (isError) {
    return (
      <div role="alert">
        <PanelState
          icon={<CloudOff />}
          tone="danger"
          title="Couldn't load your tickets"
          description="Check your connection and try again."
        >
          {onRetry ? (
            <Button variant="secondary" size="compact" onClick={onRetry} disabled={isRefreshing}>
              Try again
            </Button>
          ) : null}
        </PanelState>
      </div>
    );
  }

  // ── Loading / refreshing state ─────────────────────────────────────────
  if (isLoading || isRefreshing) {
    return (
      <TableWrapper className={PANEL_TABLE_WRAPPER}>
        <div className="overflow-x-auto custom-scrollbar-thin">
          <Table className={cn(PANEL_TABLE, openTicketId === null && MIN_W)}>
            <THead>
              <Tr>
                {HEADERS.map((h, i) => (
                  <th
                    key={`${h}-${i}`}
                    className={cn(PANEL_TABLE_HEADING, "text-left text-[12px] font-medium leading-4 text-drive-text-muted")}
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
        <p className="px-6 py-14 text-center text-body-03 text-drive-text">No tickets match your search</p>
      );
    }
    return (
      <PanelState
        icon={<MessageSquare />}
        title="No support tickets yet"
        description="Write to our team and we will reply here as soon as possible."
      >
        <Button type="button" variant="primary" size="compact" onClick={onCreateTicket}>
          + New ticket
        </Button>
      </PanelState>
    );
  }

  // ── Loaded ─────────────────────────────────────────────────────────────
  return (
    <TableWrapper className={PANEL_TABLE_WRAPPER}>
      <div className="overflow-x-auto custom-scrollbar-thin">
        <Table className={cn(PANEL_TABLE, openTicketId === null && MIN_W)}>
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
                aria-current={row.original.id === openTicketId ? "true" : undefined}
                className={cn(PANEL_TABLE_ROW, row.original.id === openTicketId && "![--row-fill:var(--drive-row-selected)]")}
              >
                {row.getVisibleCells().map((cell) => (
                  <Td key={cell.id} cell={cell} className={PANEL_TABLE_CELL} />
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
