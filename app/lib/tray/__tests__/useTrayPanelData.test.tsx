import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import "@testing-library/jest-dom";
import { EMPTY_SNAPSHOT } from "@/app/lib/types/syncSnapshot";
import { useTrayPanelData } from "@/app/lib/tray/useTrayPanelData";
import { invoke } from "@tauri-apps/api/core";

// ── Tauri mocks ─────────────────────────────────────────────────────
//
// The popover hook talks to the backend only through raw invoke/listen and
// the window focus listener. Each test seeds what get_tray_menu_data returns.

let menuResult: {
  loggedIn: boolean;
  credits: number | null;
  substrateAddress: string | null;
  sessionReady: boolean;
};

let chatUnreadSeed = 0;

// When set, get_tray_menu_data answers with this (a backend that hangs).
let menuPending: Promise<unknown> | null = null;

let updateSeed: string | null = null;

let syncStateSeed: unknown = null;

let capturesResult: unknown = { label: null, files: [] };

// Answers for the polled lists; an Error makes the call fail.
let uploadsResult: unknown = [];
let unreadResult: unknown = 0;
const answer = (result: unknown) => (result instanceof Error ? Promise.reject(result) : Promise.resolve(result));

// The Captures list is fetched only where capture is on for this computer
// (the flag AND Rust's support), which the popover passes in.
const flags = { capture: true };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) => {
    switch (cmd) {
      case "get_tray_menu_data":
        return menuPending ?? Promise.resolve(menuResult);
      case "sp_get_snapshot":
        return Promise.resolve(EMPTY_SNAPSHOT);
      case "get_recent_uploads":
        return answer(uploadsResult);
      case "get_recent_captures":
        return capturesResult instanceof Error
          ? Promise.reject(capturesResult)
          : Promise.resolve(capturesResult);
      case "get_unread_count":
        return answer(unreadResult);
      case "chat_get_unread_count":
        return Promise.resolve(chatUnreadSeed);
      case "update_available_version":
        return Promise.resolve(updateSeed);
      case "get_sync_state":
        return Promise.resolve(syncStateSeed);
      default:
        return Promise.resolve(undefined);
    }
  }),
}));

// Backend event handlers by name, so a test can deliver a broadcast.
const eventHandlers = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    (name: string, handler: (event: { payload: unknown }) => void) => {
      eventHandlers.set(name, handler);
      return Promise.resolve(() => {
        eventHandlers.delete(name);
      });
    },
  ),
}));

// The popover's own focus, so a test can show and hide it.
let focusHandler: ((event: { payload: boolean }) => void) | null = null;
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onFocusChanged: (handler: (event: { payload: boolean }) => void) => {
      focusHandler = handler;
      return Promise.resolve(() => {});
    },
  }),
}));

describe("useTrayPanelData loading gate (F-3)", () => {
  beforeEach(() => {
    menuResult = {
      loggedIn: true,
      credits: null,
      substrateAddress: "5EZi38SomeAddrLvJs",
      sessionReady: false,
    };
  });

  it("clears loading (shows empty state, not an infinite skeleton) when a logged-in session never hydrates", async () => {
    const { result } = renderHook(() => useTrayPanelData(flags.capture));

    // Mount refresh ran once (boot-gap grace) — skeleton still up.
    await waitFor(() => expect(result.current.menu?.sessionReady).toBe(false));
    expect(result.current.loading).toBe(true);

    // A second not-ready refresh crosses the grace cap → drop the skeleton so
    // the popover renders its empty state instead of hanging forever.
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.feed).toHaveLength(0);
  });

  it("clears loading immediately once the session is ready (the already-working path)", async () => {
    menuResult = {
      loggedIn: true,
      credits: 5,
      substrateAddress: "5EZi38SomeAddrLvJs",
      sessionReady: true,
    };
    const { result } = renderHook(() => useTrayPanelData(flags.capture));

    await waitFor(() => expect(result.current.loading).toBe(false));
  });
});

describe("useTrayPanelData when one poll fails", () => {
  const signedInAs = (substrateAddress: string) => {
    menuResult = { loggedIn: true, credits: 5, substrateAddress, sessionReady: true };
  };
  beforeEach(() => {
    signedInAs("5First");
    uploadsResult = [{ name: "a.txt", actualFileName: "a.txt", label: "Work", createdAt: 1 }];
    unreadResult = 3;
  });
  afterEach(() => {
    uploadsResult = [];
    unreadResult = 0;
  });

  it("keeps what was shown, and drops it for another account", async () => {
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(result.current.feed).toHaveLength(1));
    expect(result.current.unreadCount).toBe(3);

    uploadsResult = new Error("offline");
    unreadResult = new Error("offline");
    await act(async () => void (await result.current.refresh()));
    expect(result.current.feed).toHaveLength(1);
    expect(result.current.unreadCount).toBe(3);

    signedInAs("5Second");
    await act(async () => void (await result.current.refresh()));
    expect(result.current.feed).toHaveLength(0);
    expect(result.current.unreadCount).toBe(0);
  });
});

// The popover is a separate webview: it seeds the chat count from Rust's
// remembered value (a message that arrived before this window listened would
// otherwise be missed) and then follows the cross-window broadcast — the same
// number Rust puts on the dock badge and in the window title.
describe("useTrayPanelData chat unread", () => {
  beforeEach(() => {
    eventHandlers.clear();
    chatUnreadSeed = 4;
    menuResult = {
      loggedIn: true,
      credits: 5,
      substrateAddress: "5EZi38SomeAddrLvJs",
      sessionReady: true,
    };
  });

  it("seeds from chat_get_unread_count and follows chat_unread_changed", async () => {
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(result.current.chatUnread).toBe(4));

    await waitFor(() =>
      expect(eventHandlers.has("chat_unread_changed")).toBe(true),
    );
    act(() => {
      eventHandlers.get("chat_unread_changed")?.({ payload: { count: 0 } });
    });
    expect(result.current.chatUnread).toBe(0);
  });
});

// The Captures tab lists what Rust calls captures (`get_recent_captures`),
// as finished rows; the popover never decides it.
describe("useTrayPanelData captures", () => {
  const shot = {
    name: "Screenshot 1.png",
    actualFileName: "Screenshot 1.png",
    size: 10,
    createdAt: 1,
    arionHash: "p",
    arionCid: "c",
    fileId: "f",
    minerIds: [],
    isAssigned: true,
    lastChargedAt: 0,
    isErasureCoded: false,
    mainReqHash: "",
    source: "",
    syncStatus: "synced",
    label: "Captures",
  };

  beforeEach(() => {
    flags.capture = true;
    capturesResult = { label: "Captures", files: [shot] };
    vi.mocked(invoke).mockClear();
    menuResult = {
      loggedIn: true,
      credits: 5,
      substrateAddress: "5EZi38SomeAddrLvJs",
      sessionReady: true,
    };
  });

  it("asks Rust for the account's captures and lists them as finished rows", async () => {
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(result.current.captures).toHaveLength(1));
    expect(result.current.captures[0]).toMatchObject({ name: "Screenshot 1.png", feedStatus: "completed" });
    expect(invoke).toHaveBeenCalledWith("get_recent_captures", {
      accountId: "5EZi38SomeAddrLvJs",
      limit: 10,
    });
  });

  it("shows no captures, and keeps the rest, when Rust could not list them", async () => {
    capturesResult = new Error("offline");
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.captures).toEqual([]);
    error.mockRestore();
  });

  // A production build carries the flag on Windows and Linux too, where Rust
  // reports capture unsupported.
  it("does not ask where capture is off for this computer", async () => {
    flags.capture = false;
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(invoke).not.toHaveBeenCalledWith("get_recent_captures", expect.anything());
    expect(result.current.captures).toEqual([]);
  });

  // Rust answers `capture_support` after the popover's first refresh.
  it("fetches the captures once capture turns out to be on here", async () => {
    const { result, rerender } = renderHook(({ on }) => useTrayPanelData(on), {
      initialProps: { on: false },
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(invoke).not.toHaveBeenCalledWith("get_recent_captures", expect.anything());
    rerender({ on: true });
    await waitFor(() => expect(result.current.captures).toHaveLength(1));
  });
});

// The popover lives hidden for the whole run. On Windows every distinct event
// a webview receives stays in WebView2's memory, so the frequent feeds (sync
// progress, direct uploads) are listened to only while it is on screen, and
// re-read when it opens. The chain block is not listened to at all.
describe("useTrayPanelData live feeds follow visibility", () => {
  const LIVE = ["sync_progress_snapshot", "remote_upload_progress", "sync_state_changed"];

  beforeEach(() => {
    eventHandlers.clear();
    focusHandler = null;
    updateSeed = null;
    menuResult = {
      loggedIn: true,
      credits: 5,
      substrateAddress: "5EZi38SomeAddrLvJs",
      sessionReady: true,
    };
  });

  it("listens to none of them while hidden", async () => {
    renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(eventHandlers.has("chat_unread_changed")).toBe(true));
    for (const name of LIVE) expect(eventHandlers.has(name)).toBe(false);
  });

  it("follows them while shown and stops on hide", async () => {
    renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(focusHandler).not.toBeNull());

    act(() => focusHandler?.({ payload: true }));
    await waitFor(() => {
      for (const name of LIVE) expect(eventHandlers.has(name)).toBe(true);
    });

    act(() => focusHandler?.({ payload: false }));
    for (const name of LIVE) expect(eventHandlers.has(name)).toBe(false);
  });

  // Nothing in the popover shows the chain block, and a feed every ~6 s is
  // what grew WebView2's memory: it is never asked for or listened to.
  it("never asks for the chain block", async () => {
    renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(focusHandler).not.toBeNull());
    act(() => focusHandler?.({ payload: true }));
    await waitFor(() => expect(eventHandlers.has("sync_progress_snapshot")).toBe(true));
    expect(eventHandlers.has("block_number_updated")).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("get_block_status");
  });

  // The popover does not hear the rest of an upload while hidden, so the row
  // it last saw must not come back at that percentage on the next open.
  it("does not keep a direct upload's last row across a hide", async () => {
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(focusHandler).not.toBeNull());
    act(() => focusHandler?.({ payload: true }));
    await waitFor(() => expect(eventHandlers.has("remote_upload_progress")).toBe(true));
    act(() => {
      eventHandlers.get("remote_upload_progress")?.({
        payload: {
          batchId: 1,
          path: "Captures/clip.mov",
          fileName: "clip.mov",
          label: "Captures",
          bytesTransferred: 43,
          totalBytes: 100,
          status: "inProgress",
        },
      });
    });
    expect(result.current.snapshot.files.map((f) => f.path)).toContain("Captures/clip.mov");

    act(() => focusHandler?.({ payload: false }));
    act(() => focusHandler?.({ payload: true }));
    await waitFor(() => expect(eventHandlers.has("remote_upload_progress")).toBe(true));
    expect(result.current.snapshot.files.map((f) => f.path)).not.toContain("Captures/clip.mov");
  });

  it("reads Rust's sync state at once, again when shown, and follows its changes", async () => {
    syncStateSeed = { state: { kind: "paused" }, lastSyncedAt: null, folders: [] };
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    // Read once while hidden, like the snapshot, so the first show is right.
    await waitFor(() => expect(result.current.syncState?.state).toEqual({ kind: "paused" }));
    await waitFor(() => expect(focusHandler).not.toBeNull());
    // Hidden, it does not listen.
    expect(eventHandlers.has("sync_state_changed")).toBe(false);

    syncStateSeed = { state: { kind: "offline" }, lastSyncedAt: null, folders: [] };
    act(() => focusHandler?.({ payload: true }));
    await waitFor(() => expect(result.current.syncState?.state).toEqual({ kind: "offline" }));

    act(() => {
      eventHandlers.get("sync_state_changed")?.({
        payload: { state: { kind: "failed", files: 2 }, lastSyncedAt: 5, folders: [] },
      });
    });
    expect(result.current.syncState?.state).toEqual({ kind: "failed", files: 2 });
    syncStateSeed = null;
  });

  it("shows the update Rust found when it opens", async () => {
    updateSeed = "0.6.30";
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(focusHandler).not.toBeNull());
    act(() => focusHandler?.({ payload: true }));
    await waitFor(() => expect(result.current.updateVersion).toBe("0.6.30"));
  });
});

// The popover refreshes on a 5 s poll, on focus and on the shown signal. A
// backend that stops answering must leave one call waiting, not a new round
// per tick.
describe("useTrayPanelData against a backend that stopped answering", () => {
  beforeEach(() => {
    eventHandlers.clear();
    focusHandler = null;
    menuPending = new Promise(() => undefined);
    vi.mocked(invoke).mockClear();
  });

  it("keeps one refresh outstanding however often it is asked", async () => {
    const { result } = renderHook(() => useTrayPanelData(flags.capture));
    await waitFor(() => expect(focusHandler).not.toBeNull());
    act(() => focusHandler?.({ payload: true }));
    act(() => eventHandlers.get("hippius:tray-panel-shown")?.({ payload: null }));
    for (let i = 0; i < 20; i++) void result.current.refresh();

    const asked = vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "get_tray_menu_data");
    expect(asked).toHaveLength(1);
    menuPending = null;
  });
});
