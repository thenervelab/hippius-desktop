import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";

vi.mock("@/app/lib/hooks/useSupportTicketMessages", () => ({
  default: ({ ticket_id }: { ticket_id: number }) => ({
    data: { results: [{ id: ticket_id, body: `Message of ${ticket_id}`, author_is_staff: false, author_is_requester: true, author_display: "Alex", created_at: "2026-12-01T10:00:00Z", attachments: [] }] },
    isLoading: false,
    isFetching: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@/app/lib/hooks/usePostTicketMessage", () => ({ default: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/app/lib/hooks/useUploadTicketAttachment", () => ({ default: () => ({ mutateAsync: vi.fn() }) }));
vi.mock("@/app/lib/hooks", () => ({ useBreakpoint: () => ({ isDesktop: true, isLargeDesktop: false }) }));

import { insightsPanelTargetAtom, ticketPanelTargetAtom } from "@/app/lib/global-atoms/sidePanelAtoms";
import type { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import TicketPanel from "../TicketPanel";

const ticket = (id: number, subject: string) =>
  ({ id, subject, status: "open", priority: "high" }) as unknown as SupportTicket;

let store: ReturnType<typeof createStore>;
beforeEach(() => {
  store = createStore();
  render(
    <Provider store={store}>
      <TicketPanel />
    </Provider>,
  );
});
afterEach(cleanup);

describe("TicketPanel", () => {
  it("opens the ticket's messages beside the page and closes", () => {
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    act(() => store.set(ticketPanelTargetAtom, ticket(1, "Upload stays at 21%")));
    expect(screen.getByRole("complementary", { name: "Upload stays at 21%" })).toHaveTextContent("Message of 1");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(store.get(ticketPanelTargetAtom)).toBeNull();
  });

  it("gives way to another side panel", () => {
    act(() => store.set(ticketPanelTargetAtom, ticket(1, "First")));
    act(() => store.set(insightsPanelTargetAtom, {} as never));
    expect(store.get(ticketPanelTargetAtom)).toBeNull();
  });
});
