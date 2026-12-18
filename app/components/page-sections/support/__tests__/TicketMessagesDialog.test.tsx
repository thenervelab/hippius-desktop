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
  toast.success.mockReset();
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

describe("a reply's files", () => {
  it("keeps a file whose upload failed, says why, and sends it to the same message on Try again", async () => {
    tauri.onInvoke("pick_ticket_attachment", () => ({ token: "tok", name: "LARGE-PHOTO.JPG", size: 1_323_536 }));
    tauri.onInvoke("post_ticket_message", () => ({ id: 99 }));
    tauri.onInvoke("upload_ticket_attachment", () => {
      throw { kind: "Validation", message: "This file is too large for the server. Attach a file under 1 MB." };
    });
    renderDialog();
    write("Here is the photo");
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    await screen.findByText("LARGE-PHOTO.JPG");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Not attached. This file is too large for the server.");
    expect(screen.getByText("LARGE-PHOTO.JPG")).toBeTruthy();
    expect(toast.error).toHaveBeenCalledWith("Your message was sent, but a file wasn't attached.");
    expect(toast.success).not.toHaveBeenCalled();

    tauri.onInvoke("upload_ticket_attachment", () => ({ id: 1, filename: "LARGE-PHOTO.jpg", file: "", uploaded_at: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("LARGE-PHOTO.JPG")).toBeNull());
    const uploads = tauri.core.invoke.mock.calls.filter(([cmd]) => cmd === "upload_ticket_attachment");
    expect(uploads).toHaveLength(2);
    for (const [, args] of uploads) {
      expect(args).toMatchObject({ ticketId: "1", messageId: "99", attachment: "tok" });
    }
    const posts = tauri.core.invoke.mock.calls.filter(([cmd]) => cmd === "post_ticket_message");
    expect(posts).toHaveLength(1);
  });

  it("lets a failed file be removed", async () => {
    tauri.onInvoke("pick_ticket_attachment", () => ({ token: "tok", name: "shot.png", size: 5 }));
    tauri.onInvoke("post_ticket_message", () => ({ id: 99 }));
    tauri.onInvoke("upload_ticket_attachment", () => {
      throw { kind: "ServiceUnavailable", message: "The file couldn't be sent. Check your connection, then try again." };
    });
    renderDialog();
    write("Shot");
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    await screen.findByText("shot.png");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Remove shot.png" }));
    expect(screen.queryByText("shot.png")).toBeNull();
  });

  it("clears a file once it is sent", async () => {
    tauri.onInvoke("pick_ticket_attachment", () => ({ token: "tok", name: "shot.png", size: 5 }));
    tauri.onInvoke("post_ticket_message", () => ({ id: 99 }));
    tauri.onInvoke("upload_ticket_attachment", () => ({ id: 1, filename: "shot.png", file: "", uploaded_at: "" }));
    renderDialog();
    write("Shot");
    fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
    await screen.findByText("shot.png");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(screen.queryByText("shot.png")).toBeNull();
  });

  it("names the limit on the attach button", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Attach files" }).getAttribute("title")).toContain("up to 1 MB");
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
