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
const picker = vi.hoisted(() => ({ selectFilePath: vi.fn() }));
vi.mock("@/app/lib/utils/tauri", () => picker);
const fs = vi.hoisted(() => ({ stat: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => fs);

import CreateTicketModal from "../CreateTicketModal";

// A file the server would refuse is refused when it is picked, and a ticket
// whose file was not attached keeps the form open on that file.
describe("CreateTicketModal attachment", () => {
  beforeEach(() => {
    tauri.reset();
    toast.error.mockReset();
    picker.selectFilePath.mockReset();
    fs.stat.mockReset();
  });

  it("says what it takes, and how large", () => {
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} />);
    expect(screen.getByText(/PNG, JPEG, GIF, WebP, PDF or text, up to 1 MB/)).toBeTruthy();
  });

  it("lists a large photo, which is made smaller when sent", async () => {
    picker.selectFilePath.mockResolvedValueOnce({ path: "/d/LARGE-PHOTO.JPG", name: "LARGE-PHOTO.JPG" });
    fs.stat.mockResolvedValueOnce({ size: 1_323_536 });
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /attach a file/i }));
    expect(await screen.findByText("LARGE-PHOTO.JPG")).toBeTruthy();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("refuses a file over 1 MB that is not a photo, at once", async () => {
    picker.selectFilePath.mockResolvedValueOnce({ path: "/d/report.pdf", name: "report.pdf" });
    fs.stat.mockResolvedValueOnce({ size: 1_200_000 });
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /attach a file/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This file is over 1 MB. Attach a smaller file."));
    expect(screen.getByText("Attach a File")).toBeTruthy();
  });

  it("stays open when the file was not attached, and offers Try again and Remove instead of a second ticket", () => {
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
      />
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
});
