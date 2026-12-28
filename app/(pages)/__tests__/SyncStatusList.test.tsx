import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import { EMPTY_SNAPSHOT, type FileProgress, type SyncSnapshot } from "@/app/lib/types/syncSnapshot";
import SyncStatusList from "../SyncStatusList";

// A path is only unique inside its drive. Two drives can sync a file at the
// same place, and each row must stay the file of its own drive.

const readme = (label: string): FileProgress => ({
  path: "README.md",
  fileName: "README.md",
  label,
  action: "upload",
  status: "inProgress",
  progressPercent: 40,
  bytesEncrypted: 40,
  bytesTransferred: 40,
  totalBytes: 100,
});

const snapshotOf = (files: FileProgress[]): SyncSnapshot => ({ ...EMPTY_SNAPSHOT, files });

describe("SyncStatusList rows of two drives", () => {
  afterEach(() => vi.restoreAllMocks());

  it("gives each drive's file its own row", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const onShowInFolder = vi.fn();
    render(
      <SyncStatusList
        snapshot={snapshotOf([readme("Work"), readme("Home")])}
        showLastError={false}
        onShowInFolder={onShowInFolder}
      />,
    );
    const buttons = screen.getAllByRole("button", { name: "Show README.md in its folder" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(onShowInFolder).toHaveBeenCalledWith(expect.objectContaining({ label: "Home" }));
    // React reports two children with one key.
    expect(error.mock.calls.flat().join(" ")).not.toMatch(/same key/);
  });

  it("opens the drive the row now shows when another drive's file takes its place", () => {
    const onShowInFolder = vi.fn();
    const { rerender } = render(
      <SyncStatusList snapshot={snapshotOf([readme("Work")])} showLastError={false} onShowInFolder={onShowInFolder} />,
    );
    rerender(
      <SyncStatusList snapshot={snapshotOf([readme("Home")])} showLastError={false} onShowInFolder={onShowInFolder} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show README.md in its folder" }));
    expect(onShowInFolder).toHaveBeenCalledWith(expect.objectContaining({ label: "Home" }));
  });
});
