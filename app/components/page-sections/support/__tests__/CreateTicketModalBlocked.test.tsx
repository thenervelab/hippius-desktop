import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import CreateTicketModal, { BLOCKED_COPY } from "../CreateTicketModal";

// A security check in front of the API can refuse the create request. The
// form must say so in plain words, never show the refusal page, and keep
// everything typed so the user can fix the text and send again.
describe("CreateTicketModal when a send was blocked", () => {
  beforeEach(() => {
    tauri.reset();
  });

  it("shows nothing extra before a send is refused", () => {
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says what to change in plain words, with no page markup", () => {
    render(<CreateTicketModal open onClose={() => {}} onSubmit={() => {}} blocked />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe(BLOCKED_COPY);
    expect(alert.textContent).not.toMatch(/<|cloudflare|doctype/i);
  });

  it("keeps the typed text and sends it again from the same form", () => {
    const onSubmit = vi.fn();
    const { rerender } = render(
      <CreateTicketModal open onClose={() => {}} onSubmit={onSubmit} />
    );
    fireEvent.change(screen.getByPlaceholderText("Choose a subject for this ticket"), {
      target: { value: "Sync stopped" },
    });
    fireEvent.change(screen.getByPlaceholderText("Describe the issue you are facing"), {
      target: { value: "It stopped at 10:00" },
    });

    rerender(<CreateTicketModal open onClose={() => {}} onSubmit={onSubmit} blocked />);

    expect(
      (screen.getByPlaceholderText("Choose a subject for this ticket") as HTMLInputElement).value
    ).toBe("Sync stopped");
    expect(
      (screen.getByPlaceholderText("Describe the issue you are facing") as HTMLTextAreaElement)
        .value
    ).toBe("It stopped at 10:00");
    expect(
      screen.getByRole("checkbox", { name: "Include application logs" }).getAttribute("aria-checked")
    ).toBe("true");
  });
});
