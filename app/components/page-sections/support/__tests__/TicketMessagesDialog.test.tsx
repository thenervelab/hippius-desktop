// A reply's files used to be cleared when Send was pressed, so a file whose
// upload then failed was lost with only a toast. A file now stays listed
// until it is sent; a failed one keeps its reason, Try again and Remove.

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
const picker = vi.hoisted(() => ({ selectFilePath: vi.fn() }));
vi.mock("@/app/lib/utils/tauri", () => picker);
const fs = vi.hoisted(() => ({ stat: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => fs);

import type { SupportTicket } from "@/app/lib/hooks/useSupportTickets";
import TicketMessagesDialog from "../TicketMessagesDialog";

const ticket = { id: 1, subject: "Photos", status: "open", priority: "normal" } as SupportTicket;

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TicketMessagesDialog open onClose={() => {}} ticket={ticket} />
    </QueryClientProvider>
  );
}
const write = (value: string) =>
  fireEvent.change(screen.getByPlaceholderText("Start typing"), { target: { value } });

async function attach(name: string, size: number) {
  picker.selectFilePath.mockResolvedValueOnce({ path: `/d/${name}`, name });
  fs.stat.mockResolvedValueOnce({ size });
  fireEvent.click(screen.getByRole("button", { name: "Attach files" }));
}

beforeEach(() => {
  tauri.reset();
  toast.error.mockReset();
  toast.success.mockReset();
  picker.selectFilePath.mockReset();
  fs.stat.mockReset();
  tauri.onInvoke("get_support_ticket_messages", () => ({ count: 0, next: null, previous: null, results: [] }));
  tauri.onInvoke("post_ticket_message", () => ({ id: 99 }));
});

describe("a reply's files", () => {
  it("keeps a file whose upload failed, says why, and sends it to the same message on Try again", async () => {
    tauri.onInvoke("upload_ticket_attachment", () => {
      throw { kind: "Validation", message: "This file is too large for the server. Attach a file under 1 MB." };
    });
    renderDialog();
    await attach("LARGE-PHOTO.JPG", 1_323_536);
    await screen.findByText("LARGE-PHOTO.JPG");
    write("Here is the photo");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Not attached. This file is too large for the server.");
    expect(toast.error).toHaveBeenCalledWith("Your message was sent, but a file wasn't attached.");
    expect(toast.success).not.toHaveBeenCalled();

    tauri.onInvoke("upload_ticket_attachment", () => ({ id: 1, filename: "LARGE-PHOTO.jpg", file: "", uploaded_at: "" }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("LARGE-PHOTO.JPG")).toBeNull());
    const uploads = tauri.core.invoke.mock.calls.filter(([cmd]) => cmd === "upload_ticket_attachment");
    expect(uploads).toHaveLength(2);
    for (const [, args] of uploads) {
      expect(args).toMatchObject({ ticketId: "1", messageId: "99", filePath: "/d/LARGE-PHOTO.JPG" });
    }
    expect(tauri.core.invoke.mock.calls.filter(([cmd]) => cmd === "post_ticket_message")).toHaveLength(1);
  });

  it("lets a failed file be removed", async () => {
    tauri.onInvoke("upload_ticket_attachment", () => {
      throw { kind: "Other", message: "The file couldn't be sent. Check your connection, then try again." };
    });
    renderDialog();
    await attach("shot.png", 5);
    await screen.findByText("shot.png");
    write("Shot");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Remove shot.png" }));
    expect(screen.queryByText("shot.png")).toBeNull();
  });

  it("refuses a file over 1 MB that is not a photo when it is picked", async () => {
    renderDialog();
    await attach("report.pdf", 1_200_000);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This file is over 1 MB. Attach a smaller file."));
    expect(screen.queryByText("report.pdf")).toBeNull();
  });

  it("names the limit on the attach button", () => {
    renderDialog();
    expect(screen.getByRole("button", { name: "Attach files" }).getAttribute("title")).toContain("up to 1 MB");
  });
});
