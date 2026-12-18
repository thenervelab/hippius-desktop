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
    expect(screen.getByText("Attach a File")).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says why a file cannot be attached, in Rust's words", async () => {
    const message = "This file is over 5 MB.";
    tauri.onInvoke("pick_ticket_attachment", () => {
      throw { kind: "Validation", message };
    });
    fireEvent.click(renderModal());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(screen.getByText("Attach a File")).toBeTruthy();
  });

  it("says a refused file type in one plain line", async () => {
    const message = "This file type can't be attached. Use an image, PDF or text file.";
    tauri.onInvoke("pick_ticket_attachment", () => {
      throw { kind: "Validation", message };
    });
    fireEvent.click(renderModal());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(screen.getByText("Attach a File")).toBeTruthy();
  });
});
