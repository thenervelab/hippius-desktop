import type { SupportTicket } from "@/app/lib/hooks/useSupportTickets";

// The Help page's ticket list, as the Drive web app orders and filters it
// (hippius-drive `components/support/tickets-view.ts`), so both apps show
// one account's tickets the same way.

/** Every ticket, the ones still going, the ones done. */
export type TicketFilter = "all" | "open" | "solved";

export const TICKET_FILTER_OPTIONS: ReadonlyArray<{ value: TicketFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "open", label: "Open" },
  { value: "solved", label: "Solved" },
];

/** Open first, then in progress, then resolved, then closed. */
const STATUS_ORDER: Record<string, number> = {
  open: 0,
  pending: 1,
  in_progress: 1,
  resolved: 2,
  closed: 3,
};

function statusKey(status: string): string {
  return String(status ?? "").toLowerCase().replace(/[\s-]+/g, "_");
}

/** Where a status sorts: open first, unknown words last. */
export function ticketStatusRank(status: string): number {
  return STATUS_ORDER[statusKey(status)] ?? 999;
}

/** A ticket that has an answer and needs nothing more: resolved or closed. */
export function isSolvedTicket(ticket: Pick<SupportTicket, "status">): boolean {
  const key = statusKey(ticket.status);
  return key === "resolved" || key === "closed";
}

/** When the ticket last moved: its last update, else when it was opened. */
export function ticketUpdatedAt(ticket: Pick<SupportTicket, "updated_at" | "created_at">): string {
  return ticket.updated_at || ticket.created_at;
}

/** A date's time for sorting; an unreadable one sorts as the oldest. */
export function ticketTime(value: string): number {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * The rows the table draws before any column is sorted: the filter applied,
 * open tickets first. A column header sorts these again.
 */
export function ticketsView(tickets: readonly SupportTicket[], filter: TicketFilter): SupportTicket[] {
  const kept = tickets.filter((ticket) =>
    filter === "all" ? true : filter === "solved" ? isSolvedTicket(ticket) : !isSolvedTicket(ticket),
  );
  return [...kept].sort((a, b) => ticketStatusRank(a.status) - ticketStatusRank(b.status));
}

/**
 * Which of the list's controls are worth drawing. An account with no ticket
 * yet gets the list's own empty state, with its "+ New ticket", and nothing
 * above it to search or filter: there is nothing to find. Once a ticket
 * exists, or a search or filter is set (so it can be cleared), or the list
 * could not be read, all of them stay. While the first answer loads the
 * search and filter stay put, so they do not blink in once tickets arrive.
 */
export function ticketsToolbar(state: {
  ticketCount: number;
  isLoading: boolean;
  isError: boolean;
  isFiltered: boolean;
}): { searchAndFilter: boolean; newTicket: boolean } {
  const hasSome = state.ticketCount > 0 || state.isFiltered || state.isError;
  return { searchAndFilter: hasSome || state.isLoading, newTicket: hasSome };
}
