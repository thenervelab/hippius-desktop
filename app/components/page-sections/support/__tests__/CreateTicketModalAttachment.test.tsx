import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import CreateTicketModal from "../CreateTicketModal";

// The attachment is picked by Rust (`pick_ticket_attachment`), which keeps the
// path and hands back a token: the modal must never take a path from a
// webview dialog, or the upload could be pointed at any file on the machine.
describe("CreateTicketModal attachment", () => {
  beforeEach(() => {
    tauri.reset();
    toast.error.mockReset();
  });

  function renderModal() {
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} />);
    return screen.getByRole("button", { name: /attach a file/i });
  }

  it("shows the file Rust picked", async () => {
    tauri.onInvoke("pick_ticket_attachment", () => ({ token: "t".repeat(64), name: "notes.txt", size: 5 }));
    fireEvent.click(renderModal());
    expect(await screen.findByText("notes.txt")).toBeTruthy();
    expect(tauri.core.invoke).toHaveBeenCalledWith("pick_ticket_attachment");
  });

  it("keeps nothing when the picker is cancelled", async () => {
    tauri.onInvoke("pick_ticket_attachment", () => null);
    fireEvent.click(renderModal());
    await waitFor(() => expect(tauri.core.invoke).toHaveBeenCalledWith("pick_ticket_attachment"));
    expect(screen.getByText("Attach a file")).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says why a file cannot be attached, in Rust's words", async () => {
    const message = "This file is over 1 MB. Attach a smaller file.";
    tauri.onInvoke("pick_ticket_attachment", () => {
      throw { kind: "Validation", message };
    });
    fireEvent.click(renderModal());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(screen.getByText("Attach a file")).toBeTruthy();
  });

  it("says a refused file type in one plain line", async () => {
    const message = "This file type can't be attached. Use an image, PDF or text file.";
    tauri.onInvoke("pick_ticket_attachment", () => {
      throw { kind: "Validation", message };
    });
    fireEvent.click(renderModal());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(screen.getByText("Attach a file")).toBeTruthy();
  });
});

describe("CreateTicketModal while a ticket is being sent", () => {
  it("stays open with what was typed, and closes once it is not", () => {
    const onClose = vi.fn();
    const form = (isLoading: boolean) => (
      <CreateTicketModal open onClose={onClose} onSubmit={() => {}} isLoading={isLoading} />
    );
    const { rerender } = render(form(false));
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Photos do not sync" } });
    rerender(form(true));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();

    rerender(form(false));
    expect(screen.getByLabelText("Subject")).toHaveProperty("value", "Photos do not sync");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("CreateTicketModal when the ticket's file was not attached", () => {
  it("says what it takes, and how large", () => {
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} />);
    expect(screen.getByText(/PNG, JPEG, GIF, WebP, PDF or text, up to 1 MB/)).toBeTruthy();
  });

  it("stays open, says why, and offers Try again and Remove instead of a second ticket", () => {
    const onRetryAttachment = vi.fn();
    const onSkipAttachment = vi.fn();
    const onSubmit = vi.fn();
    render(
      <CreateTicketModal
        open
        onClose={() => {}}
        onSubmit={onSubmit}
        attachmentFailure="This file is too large for the server. Attach a file under 1 MB."
        canRetryAttachment
        onRetryAttachment={onRetryAttachment}
        onSkipAttachment={onSkipAttachment}
      />,
    );
    expect(screen.getByText(/Your ticket was created, but the file wasn.t attached/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("too large for the server");
    expect(screen.queryByRole("button", { name: /submit ticket/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetryAttachment).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(onSkipAttachment).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("offers only Remove when the ticket has no message to attach to", () => {
    render(
      <CreateTicketModal
        open
        onClose={() => {}}
        onSubmit={() => {}}
        attachmentFailure="The ticket has no message to attach this to."
        onSkipAttachment={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });
});
