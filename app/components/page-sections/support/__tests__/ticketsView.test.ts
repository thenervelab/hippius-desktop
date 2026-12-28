import { describe, expect, it } from "vitest";

import type { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import { isSolvedTicket, ticketUpdatedAt, ticketsView } from "../ticketsView";

const ticket = (id: number, status: string, updated_at = "") =>
  ({ id, status, subject: `#${id}`, created_at: "2026-01-01T00:00:00Z", updated_at }) as SupportTicket;

const TICKETS = [ticket(1, "closed"), ticket(2, "open"), ticket(3, "resolved"), ticket(4, "in_progress"), ticket(5, "Pending")];

describe("ticketsView", () => {
  it("lists open tickets first, then the ones in progress, then the solved ones", () => {
    expect(ticketsView(TICKETS, "all").map((t) => t.id)).toEqual([2, 4, 5, 3, 1]);
  });

  it("keeps what the filter asks for", () => {
    expect(ticketsView(TICKETS, "open").map((t) => t.id)).toEqual([2, 4, 5]);
    expect(ticketsView(TICKETS, "solved").map((t) => t.id)).toEqual([3, 1]);
  });

  it("counts resolved and closed as solved, whatever their case", () => {
    // The API's words, as it has sent them, not only the typed ones.
    const status = (word: string) => ({ status: word }) as Pick<SupportTicket, "status">;
    expect(isSolvedTicket(status("Resolved"))).toBe(true);
    expect(isSolvedTicket(status("closed"))).toBe(true);
    expect(isSolvedTicket(status("in progress"))).toBe(false);
  });

  it("dates a ticket by its last update, else by when it was opened", () => {
    expect(ticketUpdatedAt(ticket(1, "open", "2026-02-01T00:00:00Z"))).toBe("2026-02-01T00:00:00Z");
    expect(ticketUpdatedAt(ticket(1, "open"))).toBe("2026-01-01T00:00:00Z");
  });
});
