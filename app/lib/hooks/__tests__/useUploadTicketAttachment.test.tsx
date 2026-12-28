import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));

import useUploadTicketAttachment from "../useUploadTicketAttachment";

describe("useUploadTicketAttachment", () => {
  beforeEach(() => tauri.reset());

  it("sends the picked file's token, never a path", async () => {
    let sent: Record<string, unknown> | undefined;
    tauri.onInvoke("upload_ticket_attachment", (args) => {
      sent = args;
      return { id: 1, filename: "notes.txt", file: "https://x/notes.txt", uploaded_at: "2026-12-11" };
    });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useUploadTicketAttachment(), { wrapper });
    await act(() => result.current.mutateAsync({ ticket_id: "12", message_id: "34", attachment: "tok" }));
    expect(sent).toEqual({ accountId: "5Account", ticketId: "12", messageId: "34", attachment: "tok" });
  });
});
