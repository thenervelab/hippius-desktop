import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import { RemoveFolderDialog, type RemoveFolderMode } from "../RemoveFolderDialog";

function renderDialog(mode: RemoveFolderMode) {
  render(
    <RemoveFolderDialog open folderName="Work" isRemoving={false} mode={mode} onClose={vi.fn()} onConfirm={vi.fn()} />,
  );
}

describe("RemoveFolderDialog", () => {
  it("says stopping sync keeps the drive in My Drive and on this computer", () => {
    renderDialog("remove");
    expect(screen.getByText("Stop syncing \u201cWork\u201d?")).toBeInTheDocument();
    expect(
      screen.getByText("It stays in My Drive and on this computer. Changes are no longer copied between them."),
    ).toBeInTheDocument();
  });

  it("does not paint Stop syncing red, since nothing is deleted", () => {
    renderDialog("remove");
    const stop = screen.getByRole("button", { name: "Stop syncing" });
    expect(stop.className).not.toMatch(/danger|destructive/);
  });

  it("keeps leaving a shared drive red, since it ends access", () => {
    renderDialog("leave");
    const leave = screen.getByRole("button", { name: "Leave drive" });
    expect(leave.className).toMatch(/danger|destructive/);
  });
});
