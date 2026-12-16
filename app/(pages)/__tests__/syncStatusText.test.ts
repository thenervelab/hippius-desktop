import { describe, expect, it } from "vitest";

import { makeFileProgress, makeSnapshot } from "@/lib/test-utils/syncSnapshotFactory";
import type { SyncSnapshot } from "@/lib/types/syncSnapshot";
import { getFileSizeText, getPanelTitle, getPreparingText } from "../syncStatusText";

const IDLE = { isRetrying: false, hasFailed: false, isDone: false, isPreparing: false };
const title = (over: Partial<SyncSnapshot>, state: Partial<typeof IDLE> = {}) =>
  getPanelTitle(makeSnapshot([], { syncDirection: "mixed", ...over }), { ...IDLE, ...state });

describe("getPanelTitle", () => {
  it.each([
    [{ expectedUploads: 3 }, "Uploading 3 files"],
    [{ expectedDownloads: 3 }, "Downloading 3 files"],
    [{ expectedLocalDeletes: 1, expectedRemoteDeletes: 2 }, "Deleting 3 files"],
    [{ expectedUploads: 1, expectedDownloads: 2 }, "Syncing 3 files"],
  ] as const)("says what is running for %j", (over, expected) => {
    expect(title({ actualTotal: 3, ...over })).toBe(expected);
  });

  it("reads the engine's direction only when the counts name none", () => {
    expect(title({ actualTotal: 1, syncDirection: "download" })).toBe("Downloading 1 file");
    // An upload straight to the server adds to the counts, not to the direction.
    expect(title({ actualTotal: 1, syncDirection: "download", expectedUploads: 1 })).toBe("Uploading 1 file");
  });

  it("leaves the count out while it is not known", () => {
    expect(title({ actualTotal: 0, expectedUploads: 1 })).toBe("Uploading");
  });

  it("says how it ended", () => {
    expect(title({ expectedUploads: 2, syncedCount: 2 }, { isDone: true })).toBe("Uploaded 2 files");
    expect(title({ expectedRemoteDeletes: 1, deletedCount: 1 }, { isDone: true })).toBe("Deleted 1 file");
    expect(title({}, { isDone: true })).toBe("Sync complete");
    expect(title({ failedFiles: 1 }, { hasFailed: true, isDone: true })).toBe("1 file failed");
    expect(title({ failedFiles: 1 }, { isRetrying: true, hasFailed: true })).toBe("Retrying sync");
  });

  it("says Preparing before there is a plan", () => {
    expect(title({}, { isPreparing: true })).toBe("Preparing sync");
  });
});

describe("getFileSizeText", () => {
  it("puts both figures in the total's unit while the file moves", () => {
    const file = makeFileProgress("a.mov", { status: "inProgress", totalBytes: 29_210_000_000, bytesTransferred: 530_000_000 });
    expect(getFileSizeText(file)).toEqual({ done: "0.53", total: expect.stringMatching(/^29\.21\s?GB$/) });
  });

  it("states the total alone once it has settled, and nothing while it is unknown", () => {
    expect(getFileSizeText(makeFileProgress("a", { status: "completed", totalBytes: 2048 }))?.done).toBeNull();
    expect(getFileSizeText(makeFileProgress("a", { status: "error", totalBytes: 2048 }))?.done).toBeNull();
    expect(getFileSizeText(makeFileProgress("a", { status: "error", totalBytes: 2000, bytesTransferred: 1500 }))).toEqual({ done: "1.5", total: "2 KB" });
    expect(getFileSizeText(makeFileProgress("a", { status: "pending", totalBytes: 2048 }))?.done).toBe("0");
    expect(getFileSizeText(makeFileProgress("a"))).toBeNull();
  });

  it("never shows more done than there is", () => {
    const file = makeFileProgress("a", { status: "encrypting", totalBytes: 1000, bytesEncrypted: 1400 });
    expect(getFileSizeText(file)?.done).toBe("1");
  });
});

describe("getPreparingText", () => {
  const text = (over: Partial<SyncSnapshot>) => getPreparingText(makeSnapshot([], over));

  it("prefers what is waiting, then what was scanned, then what was fetched", () => {
    const fetched = { preparingFetchedEntries: 5, preparingFetchTotalEntries: 9 };
    const scanned = { preparingScannedFiles: 1234, ...fetched };
    expect(text({ preparingPendingFiles: 12, preparingPendingBytes: 1_200_000_000, ...scanned })).toMatch(/^12 files · 1\.2GB$/);
    expect(text(scanned)).toMatch(/^1.?234 files scanned$/);
    expect(text(fetched)).toBe("5/9 entries");
    expect(text({})).toBeNull();
  });
});
