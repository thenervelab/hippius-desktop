import { describe, expect, it } from "vitest";

import {
  folderSyncState,
  syncedAgo,
  syncStateLabel,
  syncStateSentence,
  syncStateTone,
  type SyncState,
  type SyncStateReport,
} from "../syncState";

describe("the words for each sync state", () => {
  it.each([
    [{ kind: "upToDate" }, "Up to date", "synced"],
    [{ kind: "syncing", files: 12 }, "Syncing 12 files", "active"],
    [{ kind: "syncing", files: 1 }, "Syncing 1 file", "active"],
    [{ kind: "syncing", files: 0 }, "Syncing", "active"],
    [{ kind: "paused" }, "Paused", "attention"],
    [{ kind: "offline" }, "Offline", "attention"],
    [{ kind: "needsSignIn" }, "Sign in to sync", "failed"],
    [{ kind: "storageFull" }, "Storage full", "failed"],
    [{ kind: "failed", files: 3 }, "3 can't sync", "failed"],
    [{ kind: "failed", files: 0 }, "Can't sync", "failed"],
    [{ kind: "noFolders" }, "No folders", "idle"],
  ] as Array<[SyncState, string, string]>)("%o reads %s", (state, label, tone) => {
    expect(syncStateLabel(state)).toBe(label);
    expect(syncStateTone(state)).toBe(tone);
    expect(syncStateSentence(state).length).toBeGreaterThan(0);
  });

  it("groups thousands, so a big sync reads as a number", () => {
    expect(syncStateLabel({ kind: "syncing", files: 12345 })).toBe("Syncing 12,345 files");
  });

  it("tells the user what to do where there is something to do", () => {
    expect(syncStateSentence({ kind: "needsSignIn" })).toMatch(/Sign in/);
    expect(syncStateSentence({ kind: "storageFull" })).toMatch(/Upgrade your plan or free up space/);
  });
});

describe("syncedAgo", () => {
  const now = Date.UTC(2026, 11, 29, 12, 0, 0);
  const day = (at: number) => `on ${new Date(at).toISOString().slice(0, 10)}`;

  it.each([
    [10_000, "Synced just now"],
    [2 * 60_000, "Synced 2 min ago"],
    [59 * 60_000 + 59_000, "Synced 59 min ago"],
    [3 * 3_600_000, "Synced 3 hr ago"],
    [30 * 3_600_000, "Synced yesterday"],
    [4 * 86_400_000, "Synced 4 days ago"],
    [10 * 86_400_000, "Synced on 2026-12-19"],
  ])("%i ms ago reads %s", (ago, text) => {
    expect(syncedAgo(now - ago, now, day)).toBe(text);
  });

  it("never says a time in the future", () => {
    expect(syncedAgo(now + 60_000, now, day)).toBe("Synced just now");
  });
});

describe("folderSyncState", () => {
  const report: SyncStateReport = {
    state: { kind: "upToDate" },
    lastSyncedAt: 1,
    folders: [{ label: "work", folderName: "Work", state: { kind: "paused" }, lastSyncedAt: 1 }],
  };

  it("finds a folder by its label", () => {
    expect(folderSyncState(report, "work")?.state).toEqual({ kind: "paused" });
    expect(folderSyncState(report, "home")).toBeUndefined();
    expect(folderSyncState(null, "work")).toBeUndefined();
  });
});
