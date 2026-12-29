import { describe, it, expect } from "vitest";
import {
  EMPTY_SNAPSHOT,
  type SyncSnapshot,
  type FileProgress,
} from "@/app/lib/types/syncSnapshot";
import type { SyncState, SyncStateReport } from "@/app/lib/sync/syncState";
import { trayIconFor } from "@/app/lib/tray/trayIconState";

// The tray icon's dot is the one sync state said in colour: blue while
// syncing, amber when paused or offline, red when something needs the user,
// none when up to date. The watcher in `useTraySync` only paints what this
// returns.

function snap(overrides: Partial<SyncSnapshot>): SyncSnapshot {
  return { ...EMPTY_SNAPSHOT, ...overrides };
}

function file(overrides: Partial<FileProgress>): FileProgress {
  return {
    path: "a/b.txt",
    fileName: "b.txt",
    label: "drive",
    action: "upload",
    status: "completed",
    progressPercent: 100,
    bytesEncrypted: 0,
    bytesTransferred: 0,
    totalBytes: 0,
    ...overrides,
  };
}

function report(state: SyncState): SyncStateReport {
  return { state, lastSyncedAt: null, folders: [] };
}

const SYNCING = snap({
  files: [file({ status: "inProgress", progressPercent: 40 })],
  widgetState: "active",
  effectiveInProgress: true,
  totalFiles: 3,
  completedFiles: 1,
  actualTotal: 3,
  startedAt: 1000,
  widgetVisible: true,
});

const FAILED = snap({
  files: [file({ status: "error", error: "Your storage is full" })],
  widgetState: "completed",
  effectiveCompleted: true,
  statusVariant: "error",
  totalFiles: 1,
  failedFiles: 1,
  actualTotal: 1,
  startedAt: 1000,
  widgetVisible: true,
});

describe("trayIconFor: Rust's sync state decides", () => {
  it.each([
    [{ kind: "upToDate" }, "default"],
    [{ kind: "noFolders" }, "default"],
    [{ kind: "syncing", files: 12 }, "syncing"],
    [{ kind: "syncing", files: 0 }, "syncing"],
    [{ kind: "paused" }, "paused"],
    [{ kind: "offline" }, "paused"],
    [{ kind: "needsSignIn" }, "attention"],
    [{ kind: "storageFull" }, "attention"],
    [{ kind: "failed", files: 3 }, "attention"],
  ] as [SyncState, string][])("%o shows %s", (state, icon) => {
    expect(trayIconFor(report(state), EMPTY_SNAPSHOT)).toBe(icon);
  });

  // The old icon showed its healthy "completed" mark after a cycle with
  // failures, and nothing for a paused folder.
  it("never shows a failing or paused computer as healthy, whatever the snapshot says", () => {
    expect(trayIconFor(report({ kind: "failed", files: 1 }), EMPTY_SNAPSHOT)).toBe("attention");
    expect(trayIconFor(report({ kind: "paused" }), EMPTY_SNAPSHOT)).toBe("paused");
    expect(trayIconFor(report({ kind: "storageFull" }), SYNCING)).toBe("attention");
  });

  it("keeps the state's icon while a snapshot still shows the last cycle", () => {
    expect(trayIconFor(report({ kind: "upToDate" }), FAILED)).toBe("default");
  });
});

describe("trayIconFor: before Rust has answered", () => {
  it("shows no dot for an idle snapshot", () => {
    expect(trayIconFor(null, EMPTY_SNAPSHOT)).toBe("default");
    expect(trayIconFor(undefined, EMPTY_SNAPSHOT)).toBe("default");
  });

  it("shows syncing while files move", () => {
    expect(trayIconFor(null, SYNCING)).toBe("syncing");
  });

  it("shows syncing while a cycle prepares", () => {
    expect(trayIconFor(null, snap({ widgetState: "preparing", widgetVisible: true }))).toBe(
      "syncing",
    );
  });

  it("shows attention for failed files", () => {
    expect(trayIconFor(null, FAILED)).toBe("attention");
  });

  it("shows no dot for a cycle that finished cleanly", () => {
    expect(
      trayIconFor(
        null,
        snap({
          files: [file({})],
          widgetState: "completed",
          effectiveCompleted: true,
          statusVariant: "success",
          totalFiles: 1,
          completedFiles: 1,
          syncedCount: 1,
          actualTotal: 1,
          overallPercent: 100,
          startedAt: 1000,
          widgetVisible: true,
        }),
      ),
    ).toBe("default");
  });
});
