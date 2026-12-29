import { afterEach, describe, expect, it, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  handler: null as ((event: { payload: unknown }) => void) | null,
  unlistened: 0,
  answer: null as unknown,
  onRead: null as (() => void) | null,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, handler: (event: { payload: unknown }) => void) => {
    tauri.handler = handler;
    return () => {
      tauri.unlistened += 1;
    };
  }),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd !== "get_sync_state") return undefined;
    tauri.onRead?.();
    return tauri.answer;
  }),
}));

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  getSyncStateReport,
  resetSyncStateStoreForTests,
  subscribeSyncState,
} from "../syncStateStore";

const report = (kind: string) => ({ state: { kind }, lastSyncedAt: null, folders: [] });

afterEach(() => {
  resetSyncStateStoreForTests();
  tauri.handler = null;
  tauri.unlistened = 0;
  tauri.answer = null;
  tauri.onRead = null;
  vi.clearAllMocks();
});

describe("the shared sync state", () => {
  it("listens before it reads, then follows every change", async () => {
    tauri.answer = report("paused");
    const reader = vi.fn();
    subscribeSyncState(reader);
    await vi.waitFor(() => expect(getSyncStateReport()).toEqual(report("paused")));
    expect(vi.mocked(listen).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(invoke).mock.invocationCallOrder[0],
    );

    tauri.handler!({ payload: report("offline") });
    expect(getSyncStateReport()).toEqual(report("offline"));
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it("drops a first read that an event overtook", async () => {
    tauri.answer = report("upToDate");
    // The change lands while the read is on its way.
    tauri.onRead = () => tauri.handler!({ payload: report("syncing") });
    subscribeSyncState(() => undefined);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("get_sync_state"));
    await Promise.resolve();
    expect(getSyncStateReport()).toEqual(report("syncing"));
  });

  it("keeps one listener for every reader and stops with the last", async () => {
    const stopA = subscribeSyncState(() => undefined);
    const stopB = subscribeSyncState(() => undefined);
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(1));
    stopA();
    expect(tauri.unlistened).toBe(0);
    stopB();
    await vi.waitFor(() => expect(tauri.unlistened).toBe(1));
  });
});
