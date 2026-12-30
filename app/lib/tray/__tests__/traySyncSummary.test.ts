import { describe, expect, it } from "vitest";
import { getTraySyncLine, getTraySyncSummary, getTrayTooltip } from "../traySyncSummary";
import type { SyncState, SyncStateReport } from "@/app/lib/sync/syncState";
import {
  EMPTY_SNAPSHOT,
  type FileProgress,
  type SyncSnapshot,
} from "@/app/lib/types/syncSnapshot";

function snap(overrides: Partial<SyncSnapshot>): SyncSnapshot {
  return { ...EMPTY_SNAPSHOT, ...overrides };
}

function errorFile(fileName: string, error: string): FileProgress {
  return {
    path: `/${fileName}`,
    fileName,
    label: "default",
    action: "upload",
    status: "error",
    progressPercent: 0,
    bytesEncrypted: 0,
    bytesTransferred: 0,
    totalBytes: 0,
    error,
  };
}

describe("getTraySyncSummary", () => {
  it("returns null when idle (no session/activity)", () => {
    expect(getTraySyncSummary(EMPTY_SNAPSHOT)).toBeNull();
  });

  it("reports an in-progress session with synced/remaining counts", () => {
    const out = getTraySyncSummary(
      snap({
        totalFiles: 5,
        actualTotal: 5,
        syncedCount: 2,
        overallPercent: 40,
        effectiveInProgress: true,
        widgetVisible: true,
      }),
    );
    expect(out).toEqual({
      tone: "active",
      percent: 40,
      statusLabel: "In progress",
      detail: "2 of 5 synced · 3 remaining",
    });
  });

  it("reports completion at 100%", () => {
    const out = getTraySyncSummary(
      snap({
        totalFiles: 3,
        actualTotal: 3,
        syncedCount: 3,
        overallPercent: 100,
        effectiveCompleted: true,
        widgetVisible: true,
      }),
    );
    expect(out).toMatchObject({
      tone: "completed",
      percent: 100,
      statusLabel: "Complete",
      detail: "3 of 3 files synced",
    });
  });

  it("reports failures (failure outranks completion)", () => {
    const out = getTraySyncSummary(
      snap({
        totalFiles: 4,
        actualTotal: 4,
        syncedCount: 3,
        failedFiles: 1,
        statusVariant: "error",
        effectiveCompleted: true,
        widgetVisible: true,
      }),
    );
    expect(out).toMatchObject({
      tone: "failed",
      statusLabel: "Failed",
      detail: "1 of 4 files failed",
    });
  });

  it("does not say Failed when Rust already cleared the verdict (H-080)", () => {
    // Rust classifies a local file that vanished before upload as Gone and
    // clears `statusVariant` to success while `failedFiles` stays 1. Deriving
    // "failed" from the raw count overrode that and left the tray red for a
    // sync the widget was already showing as complete.
    const out = getTraySyncSummary(
      snap({
        totalFiles: 11,
        actualTotal: 11,
        syncedCount: 10,
        failedFiles: 1,
        statusVariant: "success",
        overallPercent: 100,
        effectiveCompleted: true,
        widgetVisible: true,
        files: [
          errorFile("vanished.tmp", "The file was moved or deleted before it uploaded."),
        ],
      }),
    );
    expect(out).toMatchObject({
      tone: "completed",
      statusLabel: "Complete",
    });
  });

  it("appends the shared reason when every failed file failed the same way", () => {
    const reason = "Not enough account balance. Needs $1.00, you have $0.12.";
    const out = getTraySyncSummary(
      snap({
        totalFiles: 2,
        actualTotal: 2,
        failedFiles: 2,
        statusVariant: "error",
        effectiveCompleted: true,
        widgetVisible: true,
        files: [errorFile("a.txt", reason), errorFile("b.txt", reason)],
      }),
    );
    expect(out).toMatchObject({
      tone: "failed",
      detail: `2 of 2 files failed · ${reason}`,
    });
  });

  it("keeps a bare count when failed files have differing reasons", () => {
    const out = getTraySyncSummary(
      snap({
        totalFiles: 2,
        actualTotal: 2,
        failedFiles: 2,
        statusVariant: "error",
        effectiveCompleted: true,
        widgetVisible: true,
        files: [
          errorFile("a.txt", "Couldn't reach the server. Retrying soon."),
          errorFile("b.txt", "Server error (500). Please try again."),
        ],
      }),
    );
    expect(out?.detail).toBe("2 of 2 files failed");
  });

  it("reports the preparing state", () => {
    const out = getTraySyncSummary(snap({ widgetState: "preparing" }));
    expect(out).toMatchObject({ tone: "preparing", statusLabel: "Preparing" });
    expect(out?.detail).toBe("Preparing sync…");
  });

  it("shows the startup local-pending summary in the preparing detail", () => {
    const out = getTraySyncSummary(
      snap({
        widgetState: "preparing",
        preparingPendingFiles: 1240,
        preparingPendingBytes: 8_300_000_000,
      }),
    );
    expect(out).toMatchObject({ tone: "preparing", statusLabel: "Preparing" });
    expect(out?.detail).toContain("1,240 files");
    expect(out?.detail).toContain("pending");
  });

  it("shows the live scan counter in the preparing detail", () => {
    const out = getTraySyncSummary(
      snap({
        widgetState: "preparing",
        preparingScannedFiles: 1234,
      }),
    );
    expect(out).toMatchObject({ tone: "preparing", statusLabel: "Preparing" });
    expect(out?.detail).toBe("1,234 files scanned");
  });

  it("shows the live fetch progress when scanning is done", () => {
    const out = getTraySyncSummary(
      snap({
        widgetState: "preparing",
        preparingFetchedEntries: 40,
        preparingFetchTotalEntries: 90,
      }),
    );
    expect(out?.detail).toBe("40 of 90 entries checked");
  });

  it("prefers the startup pending summary over the live counters", () => {
    const out = getTraySyncSummary(
      snap({
        widgetState: "preparing",
        preparingPendingFiles: 1240,
        preparingPendingBytes: 8_300_000_000,
        preparingScannedFiles: 55,
      }),
    );
    expect(out?.detail).toContain("pending");
    expect(out?.detail).not.toContain("scanned");
  });

  it("clamps a stray out-of-range percent", () => {
    const out = getTraySyncSummary(
      snap({ totalFiles: 1, actualTotal: 1, overallPercent: 140, effectiveInProgress: true }),
    );
    expect(out?.percent).toBe(100);
  });
});

describe("getTraySyncLine", () => {
  it("reads Up to date when idle, and when a session finished", () => {
    expect(getTraySyncLine(EMPTY_SNAPSHOT)).toMatchObject({ tone: "synced", text: "Up to date" });
    const done = getTraySyncLine(
      snap({
        totalFiles: 3,
        actualTotal: 3,
        syncedCount: 3,
        overallPercent: 100,
        effectiveCompleted: true,
        widgetVisible: true,
      }),
    );
    expect(done).toMatchObject({ tone: "synced", text: "Up to date", detail: "3 of 3 files synced" });
  });

  it("counts the files still to go and the percent while uploading", () => {
    const line = getTraySyncLine(
      snap({
        totalFiles: 5,
        actualTotal: 5,
        syncedCount: 2,
        failedFiles: 1,
        overallPercent: 64,
        effectiveInProgress: true,
        widgetVisible: true,
      }),
    );
    // 5 planned, 2 done, 1 failed: 2 still to go.
    expect(line).toMatchObject({ tone: "active", text: "Uploading 2 · 64%", percent: 64 });
  });

  it("says Preparing before a plan is known, never 'Uploading 0'", () => {
    expect(
      getTraySyncLine(snap({ widgetState: "preparing", preparingScannedFiles: 10 })),
    ).toMatchObject({ tone: "active", text: "Preparing…", detail: "10 files scanned" });
    expect(
      getTraySyncLine(snap({ totalFiles: 0, actualTotal: 0, effectiveInProgress: true, widgetVisible: true })),
    ).toMatchObject({ tone: "active", text: "Preparing…" });
  });

  it("puts a failure first, with the count, and the shared reason in the detail", () => {
    const line = getTraySyncLine(
      snap({
        totalFiles: 3,
        actualTotal: 3,
        syncedCount: 1,
        failedFiles: 2,
        statusVariant: "error",
        widgetVisible: true,
        files: [errorFile("a.txt", "Out of credits"), errorFile("b.txt", "Out of credits")],
      }),
    );
    expect(line).toMatchObject({ tone: "failed", text: "2 failed" });
    expect(line.detail).toContain("Out of credits");
  });

  it("still reads as a failure when the engine reports one without a file count", () => {
    expect(
      getTraySyncLine(snap({ totalFiles: 1, actualTotal: 1, statusVariant: "error", widgetVisible: true })),
    ).toMatchObject({ tone: "failed", text: "Sync failed" });
  });
});

describe("getTrayTooltip", () => {
  it("says up to date when nothing is waiting", () => {
    expect(getTrayTooltip(EMPTY_SNAPSHOT)).toBe("Hippius Drive: up to date");
  });

  it("counts the files still to sync", () => {
    expect(
      getTrayTooltip(
        snap({
          totalFiles: 14,
          actualTotal: 14,
          syncedCount: 2,
          overallPercent: 20,
          effectiveInProgress: true,
          widgetVisible: true,
        }),
      ),
    ).toBe("Hippius Drive: syncing 12 files");
    expect(
      getTrayTooltip(
        snap({ totalFiles: 1, actualTotal: 1, effectiveInProgress: true, widgetVisible: true }),
      ),
    ).toBe("Hippius Drive: syncing 1 file");
  });

  it("says it is preparing before a plan is known", () => {
    expect(getTrayTooltip(snap({ widgetState: "preparing" }))).toBe(
      "Hippius Drive: preparing to sync",
    );
  });

  it("names a failure, with its count when there is one", () => {
    expect(
      getTrayTooltip(
        snap({
          totalFiles: 3,
          actualTotal: 3,
          syncedCount: 1,
          failedFiles: 2,
          statusVariant: "error",
          widgetVisible: true,
        }),
      ),
    ).toBe("Hippius Drive: 2 files failed to sync");
    expect(
      getTrayTooltip(snap({ totalFiles: 1, actualTotal: 1, statusVariant: "error", widgetVisible: true })),
    ).toBe("Hippius Drive: sync failed");
  });
});

function reportOf(state: SyncState): SyncStateReport {
  return { state, lastSyncedAt: null, folders: [] };
}

const UPLOADING = snap({
  totalFiles: 5,
  actualTotal: 5,
  syncedCount: 3,
  overallPercent: 64,
  effectiveInProgress: true,
  widgetVisible: true,
});

describe("getTraySyncLine with Rust's sync state", () => {
  it("never reads up to date while paused, offline or failing, whatever the snapshot", () => {
    // An idle snapshot: the case that used to say "All synced".
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "paused" }))).toMatchObject({
      tone: "attention",
      text: "Paused",
    });
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "offline" }))).toMatchObject({
      tone: "attention",
      text: "Offline",
    });
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "needsSignIn" }))).toMatchObject({
      tone: "failed",
      text: "Sign in to sync",
    });
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "storageFull" }))).toMatchObject({
      tone: "failed",
      text: "Storage full",
    });
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "failed", files: 3 }))).toMatchObject({
      tone: "failed",
      text: "3 can't sync",
    });
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "noFolders" }))).toMatchObject({
      tone: "idle",
      text: "No folders",
    });
  });

  it("says up to date only when Rust does", () => {
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "upToDate" }))).toMatchObject({
      tone: "synced",
      text: "Up to date",
    });
  });

  it("keeps the snapshot's count and percent while syncing", () => {
    expect(getTraySyncLine(UPLOADING, reportOf({ kind: "syncing", files: 2 }))).toMatchObject({
      tone: "active",
      text: "Uploading 2 · 64%",
      percent: 64,
    });
  });

  it("says syncing from Rust's count before the snapshot has anything moving", () => {
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "syncing", files: 12 }))).toMatchObject({
      tone: "active",
      text: "Syncing 12 files",
    });
    expect(getTraySyncLine(EMPTY_SNAPSHOT, reportOf({ kind: "syncing", files: 0 }))).toMatchObject({
      tone: "active",
      text: "Preparing…",
      preparing: true,
    });
  });

  it("lets a paused folder win over a finished snapshot", () => {
    const done = snap({
      totalFiles: 3,
      actualTotal: 3,
      syncedCount: 3,
      overallPercent: 100,
      effectiveCompleted: true,
      widgetVisible: true,
    });
    expect(getTraySyncLine(done, reportOf({ kind: "paused" })).text).toBe("Paused");
  });
});

describe("getTrayTooltip with Rust's sync state", () => {
  it.each([
    [{ kind: "upToDate" }, "Hippius Drive: up to date"],
    [{ kind: "paused" }, "Hippius Drive: paused"],
    [{ kind: "offline" }, "Hippius Drive: offline"],
    [{ kind: "needsSignIn" }, "Hippius Drive: sign in to sync"],
    [{ kind: "storageFull" }, "Hippius Drive: storage full"],
    [{ kind: "failed", files: 3 }, "Hippius Drive: 3 files can't sync"],
    [{ kind: "failed", files: 1 }, "Hippius Drive: 1 file can't sync"],
    [{ kind: "failed", files: 0 }, "Hippius Drive: can't sync"],
    [{ kind: "noFolders" }, "Hippius Drive: no folders syncing"],
  ] as Array<[SyncState, string]>)("says %o as %s", (state, text) => {
    expect(getTrayTooltip(EMPTY_SNAPSHOT, reportOf(state))).toBe(text);
  });

  it("counts from the snapshot while it moves, and from Rust before it does", () => {
    expect(getTrayTooltip(UPLOADING, reportOf({ kind: "syncing", files: 2 }))).toBe(
      "Hippius Drive: syncing 2 files",
    );
    expect(getTrayTooltip(EMPTY_SNAPSHOT, reportOf({ kind: "syncing", files: 12 }))).toBe(
      "Hippius Drive: syncing 12 files",
    );
    expect(getTrayTooltip(EMPTY_SNAPSHOT, reportOf({ kind: "syncing", files: 0 }))).toBe(
      "Hippius Drive: preparing to sync",
    );
  });
});
