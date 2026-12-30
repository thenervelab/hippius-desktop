import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, configure } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import React from "react";

// These tests assert through a long async chain (mount → init effect →
// snapshot watcher → IPC → setIcon), so allow generous async-util time —
// the default 1s can flake on a loaded CI runner.
configure({ asyncUtilTimeout: 5000 });

// ── Mock infrastructure ─────────────────────────────────────────────
//
// `useTraySync` is thin Tauri glue: it builds the right-click context menu,
// attaches one tray icon, and drives that icon's artwork from sync snapshots.
// The icon DECISION logic is unit-tested in `tray/trayIconState.test.ts`; these
// tests pin the glue — that the attached menu carries the expected entries and
// that a snapshot actually reaches `setIcon`.

type TrayNewOpts = {
  menu?: { items?: { text: string }[] };
  action?: (e: unknown) => void | Promise<void>;
};

const mocks = vi.hoisted(() => {
  const trayNewCalls: TrayNewOpts[] = [];
  const trayCloseCalls: number[] = [];
  const setIconCalls: string[] = [];
  const setTooltipCalls: string[] = [];
  const invokeCmds: string[] = [];
  const invokeCalls: { cmd: string; args: unknown }[] = [];
  const setMenuCalls: { items?: { text: string }[] }[] = [];
  const windowActions: string[] = [];
  const listenedEvents: string[] = [];
  let snapshotListener: ((e: { payload: unknown }) => void) | null = null;
  let releasedListener: ((e: { payload: unknown }) => void) | null = null;
  let syncStateListener: ((e: { payload: unknown }) => void) | null = null;

  // A syncing snapshot: only the fields the tray's sync line reads matter.
  const SYNCING_SNAPSHOT = {
    files: [{ action: "upload", status: "inProgress" }],
    widgetState: "active",
    effectiveInProgress: true,
    totalFiles: 3,
    completedFiles: 1,
    failedFiles: 0,
    overallPercent: 33,
    progressBytes: 100,
    startedAt: 1000,
    actualTotal: 3,
    syncedCount: 1,
    deletedCount: 0,
    widgetVisible: true,
  };

  class MockMenuItem {
    id?: string;
    text: string;
    enabled: boolean;
    constructor(o: { id?: string; text: string; enabled?: boolean }) {
      this.id = o.id;
      this.text = o.text;
      this.enabled = o.enabled ?? true;
    }
    static async new(o: { id?: string; text: string; enabled?: boolean }) {
      return new MockMenuItem(o);
    }
    async setText(t: string) {
      this.text = t;
    }
    async setEnabled(e: boolean) {
      this.enabled = e;
    }
  }
  class MockPredefinedMenuItem {
    text = "—separator—";
    static async new() {
      return new MockPredefinedMenuItem();
    }
  }
  class MockMenu {
    items: { text: string }[];
    constructor(o?: { items?: { text: string }[] }) {
      this.items = o?.items ? [...o.items] : [];
    }
    static async new(o?: { items?: { text: string }[] }) {
      return new MockMenu(o);
    }
  }
  class MockTrayIcon {
    // Mirrors the real registry: `getById` returns the live icon once created,
    // so `setTrayIcon` takes its `setIcon` path instead of recreating.
    static current: MockTrayIcon | null = null;
    static failSetIconOnce = false;
    static async getById() {
      return MockTrayIcon.current;
    }
    static async new(o: TrayNewOpts) {
      trayNewCalls.push(o);
      MockTrayIcon.current = new MockTrayIcon();
      return MockTrayIcon.current;
    }
    async setIcon(p: string) {
      if (MockTrayIcon.failSetIconOnce) {
        MockTrayIcon.failSetIconOnce = false;
        throw new Error("setIcon failed");
      }
      setIconCalls.push(p);
    }
    async setTooltip(t: string) {
      setTooltipCalls.push(t);
    }
    async close() {
      trayCloseCalls.push(Date.now());
      MockTrayIcon.current = null;
    }
    async setMenu(m: { items?: { text: string }[] }) {
      setMenuCalls.push(m);
    }
  }

  return {
    MockMenuItem,
    MockPredefinedMenuItem,
    MockMenu,
    MockTrayIcon,
    trayNewCalls,
    trayCloseCalls,
    setIconCalls,
    setTooltipCalls,
    invokeCmds,
    invokeCalls,
    setMenuCalls,
    windowActions,
    listenedEvents,
    SYNCING_SNAPSHOT,
    setSnapshotListener: (h: (e: { payload: unknown }) => void) => {
      snapshotListener = h;
    },
    getSnapshotListener: () => snapshotListener,
    setReleasedListener: (h: (e: { payload: unknown }) => void) => {
      releasedListener = h;
    },
    getReleasedListener: () => releasedListener,
    setSyncStateListener: (h: (e: { payload: unknown }) => void) => {
      syncStateListener = h;
    },
    getSyncStateListener: () => syncStateListener,
  };
});

vi.mock("@tauri-apps/api/menu", () => ({
  MenuItem: mocks.MockMenuItem,
  PredefinedMenuItem: mocks.MockPredefinedMenuItem,
  Menu: mocks.MockMenu,
}));

vi.mock("@tauri-apps/api/tray", () => ({ TrayIcon: mocks.MockTrayIcon }));

vi.mock("@tauri-apps/api/path", () => ({
  resolveResource: vi.fn(async (p: string) => `/resolved/${p}`),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: unknown) => {
    mocks.invokeCmds.push(cmd);
    mocks.invokeCalls.push({ cmd, args });
    if (cmd === "get_tray_menu_data") {
      return { loggedIn: true, credits: 5, substrateAddress: "addr" };
    }
    if (cmd === "sp_get_snapshot") return mocks.SYNCING_SNAPSHOT;
    return undefined;
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    mocks.listenedEvents.push(event);
    if (event === "sync_progress_snapshot") mocks.setSnapshotListener(handler);
    if (event === "capture_tray_icon_released") mocks.setReleasedListener(handler);
    if (event === "sync_state_changed") mocks.setSyncStateListener(handler);
    return () => {
      /* noop unlisten */
    };
  }),
}));

vi.mock("@/app/lib/tray/trayWindowActions", () => ({
  openAppWindow: vi.fn(async () => {
    mocks.windowActions.push("openApp");
  }),
  openFilesPage: vi.fn(async () => {
    mocks.windowActions.push("openFiles");
  }),
  openVirtualMachinesPage: vi.fn(async () => {
    mocks.windowActions.push("openVm");
  }),
}));

async function mountTray(
  isAuth = true,
  opts: { failSetIconOnce?: boolean; existingTray?: boolean } = {},
) {
  vi.resetModules();
  mocks.trayNewCalls.length = 0;
  mocks.trayCloseCalls.length = 0;
  mocks.setIconCalls.length = 0;
  mocks.setTooltipCalls.length = 0;
  mocks.invokeCmds.length = 0;
  mocks.invokeCalls.length = 0;
  mocks.setMenuCalls.length = 0;
  mocks.windowActions.length = 0;
  mocks.listenedEvents.length = 0;
  // `existingTray`: the page reloaded under an icon the previous page made.
  mocks.MockTrayIcon.current = opts.existingTray ? new mocks.MockTrayIcon() : null;
  mocks.MockTrayIcon.failSetIconOnce = opts.failSetIconOnce ?? false;

  const store = createStore();
  const { useTrayInit } = await import("../useTraySync");
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(({ isAuth }: { isAuth: boolean }) => useTrayInit(isAuth), {
    wrapper,
    initialProps: { isAuth },
  });
}

/** The icon artwork the page last put on the tray. */
function lastIcon(): string | undefined {
  return mocks.setIconCalls[mocks.setIconCalls.length - 1];
}

/** What the page told Rust about sign-in, in order. */
function signedInReports(): unknown[] {
  return mocks.invokeCalls.filter((c) => c.cmd === "tray_set_signed_in").map((c) => c.args);
}

/**
 * Set `navigator.userAgent` deterministically. `userAgent` lives on the
 * prototype (no own property), so a per-test override here — reset before every
 * test below — is what keeps `detectLinuxPlatform()` order-independent. Without
 * it, the Linux test's UA leaked into later tests under CI's execution order.
 */
function setUserAgent(ua: string) {
  Object.defineProperty(globalThis.navigator, "userAgent", {
    value: ua,
    configurable: true,
  });
}

const NON_LINUX_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X) WKWebView";

// Default every test to a non-Linux UA; the Linux test opts in explicitly.
beforeEach(() => {
  setUserAgent(NON_LINUX_UA);
});

describe("useTrayInit — tray creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("attaches a single right-click context menu with Open Drive and Quit", async () => {
    await mountTray();

    await waitFor(() => {
      expect(mocks.trayNewCalls.length).toBe(1);
    });

    const attachedMenu = mocks.trayNewCalls[0].menu;
    const texts = (attachedMenu?.items ?? []).map((i) => i.text);
    expect(texts).toContain("Open Drive");
    expect(texts).toContain("Quit Hippius Drive");
    // The popover owns "Open Hippius" on macOS/Windows, so the context menu
    // must NOT carry its own (Linux is the only platform that adds it).
    expect(texts).not.toContain("Open Hippius Drive");
  });

  it("drives the tray icon from the seeded sync snapshot", async () => {
    await mountTray();

    // The init seed (`sp_get_snapshot` → a syncing snapshot) must reach
    // `setIcon`, proving the watcher → trayIconFor → setTrayIcon chain is
    // wired through the hook.
    await waitFor(() => {
      expect(mocks.setIconCalls.length).toBeGreaterThan(0);
    });
    expect(mocks.setIconCalls.some((p) => p.includes("Syncing"))).toBe(true);
  });

  it("says the sync state in the icon's tooltip", async () => {
    await mountTray();
    // The seeded snapshot: 3 planned, 1 done.
    await waitFor(() =>
      expect(mocks.setTooltipCalls).toContain("Hippius Drive: syncing 2 files"),
    );
    await waitFor(() => expect(mocks.getSnapshotListener()).toBeTruthy());

    mocks.getSnapshotListener()!({ payload: { ...mocks.SYNCING_SNAPSHOT } });
    mocks.getSnapshotListener()!({
      payload: {
        files: [],
        widgetState: "idle",
        effectiveInProgress: false,
        totalFiles: 0,
        completedFiles: 0,
        failedFiles: 0,
        overallPercent: 0,
        progressBytes: 0,
        startedAt: null,
        actualTotal: 0,
        syncedCount: 0,
        deletedCount: 0,
        widgetVisible: false,
      },
    });
    await waitFor(() =>
      expect(mocks.setTooltipCalls[mocks.setTooltipCalls.length - 1]).toBe(
        "Hippius Drive: up to date",
      ),
    );
    // The same words are not written twice in a row.
    expect(
      mocks.setTooltipCalls.filter((t) => t === "Hippius Drive: syncing 2 files"),
    ).toHaveLength(1);
  });

  it("takes the dot off when a completed snapshot is pushed", async () => {
    await mountTray();
    await waitFor(() => expect(mocks.getSnapshotListener()).toBeTruthy());
    await waitFor(() => expect(lastIcon()).toContain("Syncing"));

    mocks.getSnapshotListener()!({
      payload: {
        files: [],
        widgetState: "completed",
        effectiveInProgress: false,
        effectiveCompleted: true,
        statusVariant: "success",
        totalFiles: 3,
        completedFiles: 3,
        failedFiles: 0,
        overallPercent: 100,
        progressBytes: 300,
        startedAt: 1000,
        actualTotal: 3,
        syncedCount: 3,
        deletedCount: 0,
        widgetVisible: true,
      },
    });

    // Up to date has no dot: the plain icon.
    await waitFor(() => expect(lastIcon()).toBe("/resolved/icons/TrayIcon.png"));
  });
});

describe("useTrayInit: after a recording's mark", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // Windows: Rust draws a recording dot on the icon and puts the plain icon
  // back when the recording ends. Only this page knows a sync was running,
  // so it paints its own icon again, even though it asked for that one
  // before the recording.
  it("puts its own sync icon back when Rust releases the icon", async () => {
    await mountTray();
    await waitFor(() => expect(mocks.setIconCalls.some((p) => p.includes("Syncing"))).toBe(true));
    await waitFor(() => expect(mocks.getReleasedListener()).toBeTruthy());
    const before = mocks.setIconCalls.length;
    mocks.getReleasedListener()!({ payload: null });
    await waitFor(() => expect(mocks.setIconCalls.length).toBe(before + 1));
    expect(mocks.setIconCalls[mocks.setIconCalls.length - 1]).toContain("Syncing");
    // Rust put the app's name in the tooltip; the state goes back too.
    await waitFor(() =>
      expect(
        mocks.setTooltipCalls.filter((t) => t === "Hippius Drive: syncing 2 files"),
      ).toHaveLength(2),
    );
    // macOS and Windows keep their menu through a recording.
    expect(mocks.setMenuCalls.length).toBe(0);
  });

  // Linux: Rust put the recording's own menu (Stop, Pause, Show) on the icon,
  // since AppIndicator sends no click; at the end this page's menu comes back.
  it("puts its own menu back on Linux when Rust releases the icon", async () => {
    setUserAgent("Mozilla/5.0 (X11; Linux x86_64) webkit2gtk");
    await mountTray();
    await waitFor(() => expect(mocks.getReleasedListener()).toBeTruthy());
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
    mocks.getReleasedListener()!({ payload: null });
    await waitFor(() => expect(mocks.setMenuCalls.length).toBe(1));
    const texts = (mocks.setMenuCalls[0].items ?? []).map((i) => i.text);
    expect(texts).toContain("Open Hippius Drive");
    expect(texts).toContain("Quit Hippius Drive");
    // Reported like every attach, so a recording started meanwhile gets its
    // own menu back from Rust.
    await waitFor(() =>
      expect(mocks.invokeCmds.filter((c) => c === "tray_menu_attached").length).toBe(2),
    );
  });
});

describe("useTrayInit — icon update resilience", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("recreates the tray when setIcon throws", async () => {
    // The seeded syncing snapshot drives setTrayIconSyncing → setIcon, which
    // fails once, forcing the recreate-the-tray fallback. A second TrayIcon.new
    // (with a freshly built context menu) is the observable outcome.
    await mountTray(true, { failSetIconOnce: true });

    await waitFor(() => {
      expect(mocks.trayNewCalls.length).toBeGreaterThanOrEqual(2);
    });
    // The recreated icon still carries the right-click context menu.
    const recreated = mocks.trayNewCalls[mocks.trayNewCalls.length - 1];
    const texts = (recreated.menu?.items ?? []).map((i) => i.text);
    expect(texts).toContain("Quit Hippius Drive");
  });
});

describe("useTrayInit — tray click", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // The popover stopped opening: the click went to a callback this page gave
  // the icon, and a reload of the page left that callback dead. Rust receives
  // the click itself; the page only says who is signed in.
  it("gives the icon no click callback of its own", async () => {
    await mountTray(true);
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
    expect(mocks.trayNewCalls[0].action).toBeUndefined();
  });

  it("reports sign-in to Rust, and again when it changes", async () => {
    const hook = await mountTray(true);
    await waitFor(() => expect(signedInReports()).toEqual([{ signedIn: true }]));
    hook.rerender({ isAuth: false });
    await waitFor(() => expect(signedInReports()).toEqual([{ signedIn: true }, { signedIn: false }]));
  });

  // Rust owns the recording's part in the tray (title and click): the
  // webview's copy of the phase once went stale and left the time stuck.
  it("never opens the popover or reads the capture phase itself", async () => {
    await mountTray(true);
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
    expect(mocks.invokeCmds).not.toContain("toggle_tray_panel");
    expect(mocks.invokeCmds).not.toContain("capture_stop");
    expect(mocks.invokeCmds).not.toContain("capture_state");
    expect(mocks.listenedEvents).not.toContain("capture_state_changed");
    expect(mocks.windowActions).not.toContain("openApp");
  });
});

describe("useTrayInit: the context menu is handed to Rust", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** How many times the page told Rust it attached a menu. */
  const menuReports = () =>
    mocks.invokeCmds.filter((c) => c === "tray_menu_attached").length;

  // On macOS a status item that owns a menu opens it on every click, so a
  // left click never reached Rust and the popover never opened. Rust takes
  // the menu off the status item, but only once told it is there: every
  // attach must be reported.
  it("reports the menu the new icon carries", async () => {
    await mountTray(true);
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
    await waitFor(() => expect(menuReports()).toBe(1));
  });

  it("reports the menu of an icon recreated after a failed icon update", async () => {
    await mountTray(true, { failSetIconOnce: true });
    await waitFor(() => expect(mocks.trayNewCalls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(menuReports()).toBe(mocks.trayNewCalls.length));
  });
});

describe("useTrayInit: a reload under a live icon", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // The old page's menu items called back into a page that is gone, and the
  // icon's look (sync icon, Rust's recording marks) is unknown to this one:
  // the icon is replaced, and the new one reported so Rust takes its menu off
  // the macOS status item and puts a running recording's marks back on it.
  it("replaces the icon with a fresh one and reports it", async () => {
    await mountTray(true, { existingTray: true });
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
    expect(mocks.trayCloseCalls.length).toBe(1);
    expect(mocks.trayNewCalls[0].action).toBeUndefined();
    const texts = (mocks.trayNewCalls[0].menu?.items ?? []).map((i) => i.text);
    expect(texts).toContain("Quit Hippius Drive");
    await waitFor(() =>
      expect(mocks.invokeCmds.filter((c) => c === "tray_menu_attached").length).toBe(1),
    );
    expect(signedInReports()).toEqual([{ signedIn: true }]);
  });
});

describe("useTrayInit — Linux context menu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("leads the menu with Open Hippius on Linux", async () => {
    // Overrides the top-level non-Linux default for this test only; the next
    // test's top-level beforeEach resets it.
    setUserAgent("Mozilla/5.0 (X11; Linux x86_64) webkit2gtk");

    await mountTray(true);
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));

    const texts = (mocks.trayNewCalls[0].menu?.items ?? []).map((i) => i.text);
    // The sync line first (not a button), then the way to open the app.
    expect(texts[0]).toBe("Checking sync status");
    expect(texts[2]).toBe("Open Hippius Drive");
    // One way to open the window, not two.
    expect(texts).not.toContain("Open Drive");
    // On Linux the menu shows on left-click.
    expect(
      (mocks.trayNewCalls[0] as { showMenuOnLeftClick?: boolean })
        .showMenuOnLeftClick,
    ).toBe(true);
  });
});

describe("useTrayInit: the one sync state", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const report = (state: unknown) => ({ payload: { state, lastSyncedAt: null, folders: [] } });

  it("never calls a paused, offline or failing computer up to date", async () => {
    await mountTray();
    await waitFor(() => expect(mocks.getSyncStateListener()).toBeTruthy());
    await waitFor(() => expect(mocks.setTooltipCalls.length).toBeGreaterThan(0));

    const last = () => mocks.setTooltipCalls[mocks.setTooltipCalls.length - 1];
    mocks.getSyncStateListener()!(report({ kind: "paused" }));
    await waitFor(() => expect(last()).toBe("Hippius Drive: paused"));
    mocks.getSyncStateListener()!(report({ kind: "offline" }));
    await waitFor(() => expect(last()).toBe("Hippius Drive: offline"));
    mocks.getSyncStateListener()!(report({ kind: "failed", files: 3 }));
    await waitFor(() => expect(last()).toBe("Hippius Drive: 3 files can't sync"));
    mocks.getSyncStateListener()!(report({ kind: "storageFull" }));
    await waitFor(() => expect(last()).toBe("Hippius Drive: storage full"));
  });

  // The icon's dot says the same state: blue syncing, amber paused or
  // offline, red when something needs the user, none when up to date. A
  // failure must never look healthy.
  it("puts the state's dot on the icon", async () => {
    await mountTray();
    await waitFor(() => expect(mocks.getSyncStateListener()).toBeTruthy());
    await waitFor(() => expect(lastIcon()).toContain("Syncing"));

    mocks.getSyncStateListener()!(report({ kind: "paused" }));
    await waitFor(() => expect(lastIcon()).toBe("/resolved/icons/PausedTrayIcon.png"));
    mocks.getSyncStateListener()!(report({ kind: "failed", files: 3 }));
    await waitFor(() => expect(lastIcon()).toBe("/resolved/icons/AttentionTrayIcon.png"));
    mocks.getSyncStateListener()!(report({ kind: "offline" }));
    await waitFor(() => expect(lastIcon()).toBe("/resolved/icons/PausedTrayIcon.png"));
    mocks.getSyncStateListener()!(report({ kind: "upToDate" }));
    await waitFor(() => expect(lastIcon()).toBe("/resolved/icons/TrayIcon.png"));
  });

  it("keeps Rust's state over a snapshot that looks idle", async () => {
    await mountTray();
    await waitFor(() => expect(mocks.getSyncStateListener()).toBeTruthy());
    mocks.getSyncStateListener()!(report({ kind: "storageFull" }));
    await waitFor(() => expect(lastIcon()).toBe("/resolved/icons/AttentionTrayIcon.png"));

    const paints = mocks.setIconCalls.length;
    mocks.getSnapshotListener()!({
      payload: { ...mocks.SYNCING_SNAPSHOT, files: [], widgetState: "idle", effectiveInProgress: false, totalFiles: 0, completedFiles: 0, actualTotal: 0 },
    });
    await waitFor(() => expect(mocks.setTooltipCalls[mocks.setTooltipCalls.length - 1]).toBe("Hippius Drive: storage full"));
    // Same kind: nothing repainted.
    expect(mocks.setIconCalls.length).toBe(paints);
  });

  it("asks Rust for the state once it is listening", async () => {
    await mountTray();
    await waitFor(() => expect(mocks.invokeCmds).toContain("get_sync_state"));
    expect(mocks.listenedEvents).toContain("sync_state_changed");
  });

  it("keeps the Linux menu's sync line in step", async () => {
    setUserAgent("Mozilla/5.0 (X11; Linux x86_64) webkit2gtk");
    await mountTray();
    await waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
    await waitFor(() => expect(mocks.getSyncStateListener()).toBeTruthy());
    const line = () => (mocks.trayNewCalls[0].menu?.items ?? [])[0] as { text: string; enabled?: boolean };
    expect(line().enabled).toBe(false);

    mocks.getSyncStateListener()!(report({ kind: "syncing", files: 12 }));
    await waitFor(() => expect(line().text).toBe("Syncing 12 files"));
    mocks.getSyncStateListener()!(report({ kind: "upToDate" }));
    await waitFor(() => expect(line().text).toBe("Up to date"));
  });
});

describe("useTrayInit: login watcher against a backend that stopped answering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // The watcher asks every 2 s for the whole run. When the backend stops
  // answering, a new call per tick piled up behind the old ones for days.
  it("keeps a single call outstanding instead of one per tick", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const original = vi.mocked(invoke).getMockImplementation();
    // The backend answers while the tray is built, then stops answering.
    let answered = 0;
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "get_tray_menu_data") {
        mocks.invokeCmds.push(cmd);
        if (answered++ === 0) return { loggedIn: true, credits: 5, substrateAddress: "addr" };
        return new Promise(() => undefined);
      }
      return original?.(cmd, args as never);
    });
    vi.useFakeTimers();
    try {
      await mountTray(true);
      await vi.waitFor(() => expect(mocks.trayNewCalls.length).toBe(1));
      // A minute of 2 s ticks, well past the 5 s cache.
      await vi.advanceTimersByTimeAsync(60_000);
      const asked = mocks.invokeCmds.filter((c) => c === "get_tray_menu_data").length;
      expect(asked).toBe(2);
    } finally {
      vi.useRealTimers();
      if (original) vi.mocked(invoke).mockImplementation(original);
    }
  });
});
