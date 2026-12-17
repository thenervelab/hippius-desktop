// One dialog shows every ticket, so a reply must stay with the ticket it was
// written for, and one ticket's messages must never stand under another's name.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
// A wide window: the panel is beside the page, not a sheet over it.
vi.mock("@/app/lib/hooks", async (original) => ({
  ...(await original<typeof import("@/app/lib/hooks")>()),
  useBreakpoint: () => ({ isDesktop: true, isLargeDesktop: false }),
}));

import type { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import TicketMessagesDialog from "../TicketMessagesDialog";

const ticket = (id: number, subject: string) =>
  ({ id, subject, status: "open", priority: "normal" }) as SupportTicket;
const A = ticket(1, "Cannot sign in");
const B = ticket(2, "Invoice");
const message = (id: number, body: string) => ({
  id,
  body,
  author: 1,
  author_is_staff: false,
  author_is_requester: true,
  author_display: "Me",
  message_type: "public",
  created_at: "2026-01-01T00:00:00Z",
  attachments: [],
});
const page = (...bodies: string[]) => ({
  count: bodies.length,
  next: null,
  previous: null,
  results: bodies.map((body, i) => message(i + 1, body)),
});

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dialog = (shown: SupportTicket) => (
    <QueryClientProvider client={client}>
      <TicketMessagesDialog open onClose={() => {}} ticket={shown} />
    </QueryClientProvider>
  );
  const { rerender } = render(dialog(A));
  return { show: (shown: SupportTicket) => rerender(dialog(shown)) };
}
const reply = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Reply" });
const write = (value: string) => fireEvent.change(reply(), { target: { value } });

beforeEach(() => {
  tauri.reset();
  toast.error.mockReset();
  tauri.onInvoke("get_support_ticket_messages", (args) =>
    page(args?.ticketId === 1 ? "I am locked out" : "Where is my invoice"),
  );
});

describe("the reply box", () => {
  it("keeps a reply and its files with the ticket they were added to", async () => {
    tauri.onInvoke("pick_ticket_attachment", () => ({ token: "t", name: "screen.png", size: 5 }));
    const { show } = renderDialog();
    write("It says no account");
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    await screen.findByText("screen.png");

    show(B);
    expect(reply().value).toBe("");
    expect(screen.queryByText("screen.png")).toBeNull();

    show(A);
    expect(reply().value).toBe("It says no account");
    expect(screen.getByText("screen.png")).toBeTruthy();
  });

  it("gives a reply that could not be sent back to its own ticket", async () => {
    let refuse: (reason: unknown) => void = () => {};
    tauri.onInvoke("post_ticket_message", () => new Promise((_, reject) => (refuse = reject)));
    const { show } = renderDialog();
    write("It says no account");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(tauri.core.invoke).toHaveBeenCalledWith("post_ticket_message", expect.objectContaining({ ticketId: 1 })),
    );

    show(B);
    refuse({ kind: "Other", message: "offline" });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(reply().value).toBe("");
    show(A);
    expect(reply().value).toBe("It says no account");
  });
});

describe("the messages", () => {
  it("never shows one ticket's messages while another's are read", async () => {
    let answer: (value: unknown) => void = () => {};
    tauri.onInvoke("get_support_ticket_messages", (args) =>
      args?.ticketId === 1 ? page("I am locked out") : new Promise((resolve) => (answer = resolve)),
    );
    const { show } = renderDialog();
    await screen.findByText("I am locked out");

    show(B);
    write("Hello");
    expect(screen.queryByText("I am locked out")).toBeNull();
    answer(page("Where is my invoice"));
    expect(await screen.findByText("Where is my invoice")).toBeTruthy();

    // Read already: there at once, with no wait.
    show(A);
    expect(screen.getByText("I am locked out")).toBeTruthy();
  });

  it("says they could not be read, and reads them again", async () => {
    tauri.onInvoke("get_support_ticket_messages", () => {
      throw new Error("offline");
    });
    renderDialog();
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't load the messages right now.");
    expect(screen.queryByText("No messages yet")).toBeNull();

    tauri.onInvoke("get_support_ticket_messages", () => page("I am locked out"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("I am locked out")).toBeTruthy();
  });
});
