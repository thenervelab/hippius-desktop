import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import React from "react";

// useFilesNotification is the data-projection layer history shows breaking on
// feature additions: it aggregates `hcfs_sync_completed` cycles over a sliding
// debounce window into ONE "Sync Complete" notification, caps the per-file
// detail buffer, and turns the GATED `hcfs_sync_failed_notify` into an
// immediate "Sync Failed" row. These tests pin those contracts at the IPC
// boundary — the only backend call the hook makes is `create_sync_notification`,
// so we assert on its args.
const h = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return {
    tauri: makeTauriMock(),
    refreshUnread: vi.fn(),
    state: {
      polkadotAddress: "5poll" as string | null,
      oauthSession: null as { substrateAddress?: string } | null,
    },
  };
});
vi.mock("@tauri-apps/api/core", () => h.tauri.core);
vi.mock("@tauri-apps/api/event", () => h.tauri.event);
vi.mock("@/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({
    polkadotAddress: h.state.polkadotAddress,
    oauthSession: h.state.oauthSession,
  }),
}));
// Keep the real `enabledNotificationTypesAtom` (so a test can seed it) but make
// the two refresh write-atoms inert — they otherwise fire their own invokes and
// would couple this hook test to the notification store's internals.
vi.mock("@/components/page-sections/notifications/notificationStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/page-sections/notifications/notificationStore")>();
  const { atom } = await import("jotai");
  return {
    ...actual,
    refreshUnreadCountAtom: atom(null, () => {
      h.refreshUnread();
    }),
    refreshEnabledTypesAtom: atom(null, () => {}),
  };
});
const { tauri, state, refreshUnread } = h;

import { useFilesNotification } from "@/lib/hooks/useFilesNotification";
import { enabledNotificationTypesAtom } from "@/components/page-sections/notifications/notificationStore";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";

const AGGREGATION_MS = 10_000;

/** The rows Rust saves itself; the hook only refreshes the bell for them,
 *  whatever the account or the enabled types. */
const RUST_SAVED_EVENTS = [
  "hcfs_mass_delete_held_notify",
  "hcfs_drive_disconnected_notify",
  "hcfs_cancelled_share_link_live_notify",
  "hcfs_empty_remote_notify",
];

interface CompletedOverrides {
  files_uploaded?: number;
  files_downloaded?: number;
  files_deleted_locally?: number;
  files_deleted_remotely?: number;
  files_trashed_remotely?: number;
  fileCount?: number; // how many SyncedFileDetail entries to attach
  label?: string;
}

function completed(o: CompletedOverrides) {
  const uploaded = o.files_uploaded ?? 0;
  const detailCount = o.fileCount ?? uploaded;
  return {
    label: o.label,
    files_uploaded: uploaded,
    files_downloaded: o.files_downloaded ?? 0,
    files_deleted_locally: o.files_deleted_locally ?? 0,
    files_deleted_remotely: o.files_deleted_remotely ?? 0,
    files_trashed_remotely: o.files_trashed_remotely ?? 0,
    files: Array.from({ length: detailCount }, (_, i) => ({
      fileName: `f${i}.bin`,
      totalBytes: 1,
      action: "upload",
    })),
  };
}

/** The folders this computer syncs, by sync label, as `useDriveStatuses` keeps them. */
const DRIVES = new Map([
  ["drive-7f3a", { folderName: "Photos", path: "/Users/sam/Photos", status: { kind: "active" as const } }],
  ["drive-91c2", { folderName: "Camera Uploads", path: "/Users/sam/Camera Uploads", status: { kind: "active" as const } }],
]);

function mount(enabled: boolean) {
  const store = createStore();
  store.set(driveStatusesAtom, DRIVES);
  if (enabled) store.set(enabledNotificationTypesAtom, ["Files"]);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const { unmount } = renderHook(() => useFilesNotification(), { wrapper });
  return { store, unmount };
}

// Flush the async listen registration (Promise.all in an IIFE) under fake timers.
async function flushRegistration() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function syncNotificationCalls() {
  return tauri.core.invoke.mock.calls.filter((c) => c[0] === "create_sync_notification");
}

beforeEach(() => {
  vi.useFakeTimers();
  tauri.reset();
  refreshUnread.mockClear();
  tauri.onInvoke("create_sync_notification", () => undefined);
  state.polkadotAddress = "5poll";
  state.oauthSession = null;
});

afterEach(() => {
  vi.useRealTimers();
});

function listenedEvents(): unknown[] {
  return tauri.event.listen.mock.calls.map((c) => c[0]);
}

describe("useFilesNotification — gating", () => {
  it("registers only the refreshes for Rust-saved rows when Files notifications are disabled", async () => {
    mount(false);
    await flushRegistration();
    expect(listenedEvents()).toEqual(RUST_SAVED_EVENTS);
  });

  it("registers only the refreshes for Rust-saved rows when there is no account address", async () => {
    state.polkadotAddress = null;
    mount(true);
    await flushRegistration();
    expect(listenedEvents()).toEqual(RUST_SAVED_EVENTS);
  });
});

describe("useFilesNotification — completion aggregation", () => {
  it("coalesces multiple cycles in the window into one summed notification", async () => {
    mount(true);
    await flushRegistration();

    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 2 }));
    });
    // Before the window closes nothing is sent.
    expect(syncNotificationCalls()).toHaveLength(0);

    await advance(AGGREGATION_MS - 1);
    // A second cycle resets the sliding window AND adds to the counts.
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 84 }));
    });
    await advance(AGGREGATION_MS - 1);
    expect(syncNotificationCalls()).toHaveLength(0);

    await advance(1);
    const calls = syncNotificationCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toMatchObject({
      outcome: "success",
      userAddress: "5poll",
      // Rust writes the title and the description from THESE, not from the
      // (capped) detail list.
      counts: { uploaded: 86, downloaded: 0, deletedLocally: 0, deletedRemotely: 0, trashedRemotely: 0 },
    });
    // The words are Rust's: the hook sends none.
    expect((calls[0]?.[1] as { description?: string }).description).toBeUndefined();
  });

  it("never counts one account's files in the next account's notification", async () => {
    const store = createStore();
    store.set(enabledNotificationTypesAtom, ["Files"]);
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const view = renderHook(() => useFilesNotification(), { wrapper });
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 40 }));
    });

    for (const address of [null, "5next"]) {
      state.polkadotAddress = address;
      view.rerender();
      await flushRegistration();
    }
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 1 }));
    });
    await advance(AGGREGATION_MS);

    expect(syncNotificationCalls()).toHaveLength(1);
    expect(syncNotificationCalls()[0]?.[1]).toMatchObject({ userAddress: "5next", counts: { uploaded: 1 } });
  });

  it("sends how many deletes went to Trash, summed over the window", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent(
        "hcfs_sync_completed",
        completed({ files_deleted_remotely: 8, files_trashed_remotely: 8 }),
      );
      await tauri.emitEvent(
        "hcfs_sync_completed",
        completed({ files_deleted_remotely: 4, files_trashed_remotely: 3, files_deleted_locally: 1 }),
      );
    });
    await advance(AGGREGATION_MS);
    expect(syncNotificationCalls()[0]?.[1]).toMatchObject({
      counts: { uploaded: 0, downloaded: 0, deletedLocally: 1, deletedRemotely: 12, trashedRemotely: 11 },
    });
  });

  it("reads a completion without a Trash count as none went there", async () => {
    mount(true);
    await flushRegistration();
    const older = { ...completed({ files_deleted_remotely: 2 }) } as Record<string, unknown>;
    delete older.files_trashed_remotely;
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", older);
    });
    await advance(AGGREGATION_MS);
    expect(syncNotificationCalls()[0]?.[1]).toMatchObject({
      counts: { deletedRemotely: 2, trashedRemotely: 0 },
    });
  });

  it("ignores an all-zero completion (no notification)", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 0 }));
    });
    await advance(AGGREGATION_MS);
    expect(syncNotificationCalls()).toHaveLength(0);
  });

  it("caps the file-detail buffer at 200 while keeping the count accurate", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 250, fileCount: 250 }));
    });
    await advance(AGGREGATION_MS);

    const args = syncNotificationCalls()[0]?.[1] as {
      fileDetailsJson: string;
      counts: { uploaded: number };
    };
    expect(JSON.parse(args.fileDetailsJson)).toHaveLength(200); // detail list IS capped
    // The counts are the ONLY uncapped numbers Rust can title and describe
    // with. Sending the list length instead would render "Synced 200 files"
    // for 250 files.
    expect(args.counts.uploaded).toBe(250);
  });

  it("prefers the OAuth substrate address over the polkadot address", async () => {
    state.oauthSession = { substrateAddress: "5oauth" };
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 1 }));
    });
    await advance(AGGREGATION_MS);
    expect(syncNotificationCalls()[0]?.[1]).toMatchObject({ userAddress: "5oauth" });
  });

  it("does not flush after unmount (the pending debounce is cancelled)", async () => {
    const { unmount } = mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_completed", completed({ files_uploaded: 5 }));
    });
    unmount();
    await advance(AGGREGATION_MS);
    expect(syncNotificationCalls()).toHaveLength(0);
  });
});

describe("useFilesNotification — failure path", () => {
  it("raises an error notification immediately, without the debounce window", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_failed_notify", { label: "drive-7f3a", error: "boom" });
    });
    // No timer advance: the error path is not debounced.
    const calls = syncNotificationCalls();
    expect(calls).toHaveLength(1);
    // The folder's name, never its sync label.
    expect(calls[0]?.[1]).toMatchObject({
      outcome: "error",
      description: "Couldn't sync \u201cPhotos\u201d: boom",
    });
    // A failure carries no counts: Rust's title must come from the outcome
    // alone, never from a number a success path happened to leave.
    expect((calls[0]?.[1] as { counts?: unknown }).counts).toBeUndefined();
  });

  // An unplugged disk is not a failed sync. Rust saves its own "Drive
  // Disconnected" row (`create_files_notification`, its title pinned there)
  // and says so; the hook only refreshes the bell, and never writes a
  // "Sync Failed" row for it.
  it("leaves an unplugged disk's notification to Rust and refreshes the bell", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_drive_disconnected_notify", { label: "photos" });
    });
    expect(syncNotificationCalls()).toHaveLength(0);
    expect(refreshUnread).toHaveBeenCalledTimes(1);
  });

  // A refused empty listing is the safety check holding, not a failed sync:
  // Rust saves its own "Drive Empty on Hippius" row once per episode.
  it("leaves an empty drive's notification to Rust and refreshes the bell", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_empty_remote_notify", { label: "photos" });
    });
    expect(syncNotificationCalls()).toHaveLength(0);
    expect(refreshUnread).toHaveBeenCalledTimes(1);
  });

  // Never the word "default" or a raw label the user has never seen.
  it("says 'a folder' when the payload has no label or the folder is not known here", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_sync_failed_notify", { error: "down" });
      await tauri.emitEvent("hcfs_sync_failed_notify", { label: "drive-0000", error: "down" });
    });
    for (const call of syncNotificationCalls()) {
      expect(call[1]).toMatchObject({ description: "Couldn't sync a folder: down" });
    }
    expect(syncNotificationCalls()).toHaveLength(2);
  });
});

// `hcfs_folder_restored_notify` is the GATED companion to the raw
// `hcfs_folder_recovered`, which fires when the engine finds a drive's folder missing
// on the server and puts it back from this device, discarding the local
// baseline so the whole drive re-uploads. The usual cause is deleting the
// folder from the web console. The event was emitted with NO listener anywhere
// in the app, so that re-upload reached the user as an unexplained transfer
// alongside a folder that appeared to come back by itself.
//
// The hook must bind the GATED name. The raw event ALSO fires for a brand-new
// folder whose detached registration has not reached the server yet, and
// re-fires every cycle whose listing still lacks the folder; Rust owns both
// gates (`sync::folder_restore_notify`), so listening to the raw name would
// tell a user who just added a folder that it "was missing on the server".
describe("useFilesNotification — folder restored", () => {
  it("ignores the raw hcfs_folder_recovered event", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_folder_recovered", { label: "Camera Uploads" });
    });
    expect(syncNotificationCalls()).toHaveLength(0);
  });

  it("raises a folder_restored notification naming the folder", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_folder_restored_notify", { label: "drive-91c2" });
    });
    // Not debounced: the Rust gate consumes its armed flag, so at most one
    // event per init reaches here and there is nothing to aggregate.
    const calls = syncNotificationCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toMatchObject({
      outcome: "folder_restored",
      description:
        "\u201cCamera Uploads\u201d was missing on the server, so Hippius restored it from this device. Its files are being uploaded again.",
    });
  });

  it("says 'A folder' when the payload omits the label", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_folder_restored_notify", {});
    });
    expect(syncNotificationCalls()[0]?.[1]).toMatchObject({
      outcome: "folder_restored",
      description:
        "A folder was missing on the server, so Hippius restored it from this device. Its files are being uploaded again.",
    });
  });

  it("registers no listener when Files notifications are disabled", async () => {
    mount(false);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_folder_restored_notify", { label: "photos" });
    });
    expect(syncNotificationCalls()).toHaveLength(0);
  });
});

const HELD_NOTIFY = { label: "Photos" };

// Rust saves the held-delete notification itself, once per episode, for the
// account whose drive it is and only when that account has Files
// notifications on (`create_mass_delete_held_notification`). The hook never
// saves it; it only refreshes the bell when Rust says a row was added.
describe("useFilesNotification — mass delete held", () => {
  it("refreshes the bell without saving a notification itself", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_mass_delete_held_notify", HELD_NOTIFY);
    });
    expect(syncNotificationCalls()).toHaveLength(0);
    expect(refreshUnread).toHaveBeenCalledTimes(1);
  });

  // Rust raises it once per episode, often from the first cycle after
  // launch: the bell must refresh even before the session is restored.
  it("refreshes the bell before the account or the enabled types are known", async () => {
    state.polkadotAddress = null;
    mount(false);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_mass_delete_held_notify", HELD_NOTIFY);
    });
    expect(syncNotificationCalls()).toHaveLength(0);
    expect(refreshUnread).toHaveBeenCalledTimes(1);
  });

  it("ignores the ungated hold event", async () => {
    mount(true);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_mass_delete_held", { label: "Photos", side: "server", count: 150 });
    });
    expect(syncNotificationCalls()).toHaveLength(0);
  });
});

// Rust saves this row when a Finder folder share is cancelled after its link
// was made and the link could not be revoked
// (`create_cancelled_share_link_live_notification`); the share modal is closed
// by then, so the bell is the only place the user hears of it.
describe("useFilesNotification — cancelled share whose link is still live", () => {
  it("refreshes the bell without saving a notification itself", async () => {
    state.polkadotAddress = null;
    mount(false);
    await flushRegistration();
    await act(async () => {
      await tauri.emitEvent("hcfs_cancelled_share_link_live_notify", null);
    });
    expect(syncNotificationCalls()).toHaveLength(0);
    expect(refreshUnread).toHaveBeenCalledTimes(1);
  });
});
