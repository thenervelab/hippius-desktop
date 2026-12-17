import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import TicketsTable from "../TicketsTable";

const tickets = [
  { id: 1, subject: "Cannot sign in", status: "open", priority: "normal", category: "account", created_at: "2026-01-01T00:00:00Z" },
] as SupportTicket[];

describe("TicketsTable", () => {
  it("keeps the keyboard on a ticket when the page around it draws again", () => {
    const first = vi.fn();
    const newest = vi.fn();
    const { rerender } = render(<TicketsTable data={tickets} onViewMessages={first} />);
    const subject = screen.getByRole("button", { name: "Cannot sign in" });
    subject.focus();

    rerender(<TicketsTable data={tickets} onViewMessages={newest} />);
    expect(document.activeElement).toBe(subject);
    fireEvent.click(subject);
    expect(newest).toHaveBeenCalledWith(tickets[0]);
    expect(first).not.toHaveBeenCalled();
  });
});
