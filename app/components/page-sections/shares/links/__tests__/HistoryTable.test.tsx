import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import type { ShareHistoryEntry } from "@/app/lib/tauri/shareHistory";
import HistoryTable from "../HistoryTable";

const rows: ShareHistoryEntry[] = [
  {
    shareToken: "t1",
    filename: "plan.pdf",
    folderLabel: "Docs",
    relativePath: "plan.pdf",
    plaintextSize: 10,
    mimeType: null,
    createdAt: "2026-01-01T00:00:00Z",
    expiresAt: "2026-01-08T00:00:00Z",
    endedAt: "2026-01-02T00:00:00Z",
    endReason: "revoked_here",
  },
];

describe("HistoryTable", () => {
  it("keeps the keyboard on a row's menu button when the page around it draws again", () => {
    const { rerender } = render(<HistoryTable rows={rows} onRemove={vi.fn()} />);
    const menu = screen.getByRole("button", { name: /plan\.pdf/ });
    menu.focus();
    rerender(<HistoryTable rows={rows} onRemove={vi.fn()} />);
    expect(document.activeElement).toBe(menu);
  });
});
