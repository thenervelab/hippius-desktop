import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore, type WritableAtom } from "jotai";
import SyncStatusHandler from "../SyncStatusHandler";
import { snapshotAtom } from "@/lib/hooks/useSyncSnapshot";
import { makeFileProgress, makeSnapshot } from "@/lib/test-utils/syncSnapshotFactory";
import { EMPTY_SNAPSHOT, type FileProgress, type SyncSnapshot } from "@/lib/types/syncSnapshot";
import { SETTLED_HIDE_MS } from "../useSyncPanelVisibility";

// ── Tauri mocks ─────────────────────────────────────────────────────
//
// The handler is a pure projection of `snapshot.widgetVisible` — all
// visibility/latching decisions (auto-reopen, heartbeat suppression,
// dismiss-then-new-session) now live in Rust. These tests pin that
// contract: given snapshot X, does the handler render the widget and
// dispatch user actions correctly? State-transition rules themselves
// are covered by Rust-side tests in `src-tauri/`.

const invokeCalls: Array<{ cmd: string; args: unknown }> = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string, args?: unknown) => {
    invokeCalls.push({ cmd, args });
    return Promise.resolve(EMPTY_SNAPSHOT);
  }),
}));

const listenHandlers = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, handler: (e: { payload: unknown }) => void) => {
    listenHandlers.set(event, handler);
    return Promise.resolve(() => { listenHandlers.delete(event); });
  }),
}));

// Mock SyncStatusDialog to inspect props. The widget is rendered iff
// `open === true` — matching the handler's pass-through of
// `snapshot.widgetVisible`. We surface intent fields as data attributes
// so we can pin that the handler hands the new optional fields to the
// dialog without reading or mutating them — they should pass straight
// through. Rendering of the actual "X of Y" line is verified directly against SyncStatusDialog in `SyncStatusDialog.test.tsx`.
const listClosed = vi.hoisted(() => ({ call: () => {} }));
vi.mock("../SyncStatusDialog", () => ({
  default: ({ snapshot, open, onListClosed }: {
    snapshot: SyncSnapshot;
    open: boolean;
    onListClosed: () => void;
  }) => {
    listClosed.call = onListClosed;
    return open ? (
      <div
        data-testid="sync-widget"
        data-started-at={snapshot.startedAt}
        data-intent-active={String(snapshot.intentActive ?? "undefined")}
        data-intent-total-bytes={String(snapshot.intentTotalBytes ?? "undefined")}
        data-intent-completed-bytes={String(snapshot.intentCompletedBytes ?? "undefined")}
      >
        Widget visible
      </div>
    ) : null;
  },
}));

function createTestStore(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  atomValues?: Array<[WritableAtom<any, any[], void>, any]>,
) {
  const store = createStore();
  if (atomValues) {
    for (const [atom, value] of atomValues) {
      store.set(atom, value);
    }
  }
  return store;
}

/** Visible snapshot: Rust has decided the widget should be shown. */
function visibleSnapshot(overrides: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return makeSnapshot([], {
    startedAt: 1000,
    widgetVisible: true,
    widgetState: "completed",
    ...overrides,
  });
}

/** Hidden snapshot: Rust has decided the widget should NOT be shown. */
function hiddenSnapshot(overrides: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return makeSnapshot([], {
    startedAt: 1000,
    widgetVisible: false,
    widgetState: "idle",
    ...overrides,
  });
}

describe("SyncStatusHandler – projection of widgetVisible", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listenHandlers.clear();
    invokeCalls.length = 0;
  });

  it("renders the widget when widgetVisible is true", () => {
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );

    expect(queryByTestId("sync-widget")).toBeInTheDocument();
  });

  it("renders nothing when widgetVisible is false", () => {
    const store = createTestStore([[snapshotAtom, hiddenSnapshot()]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );

    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();
  });

  it("reacts when Rust flips widgetVisible false → true (e.g. new session starts)", () => {
    const store = createTestStore([[snapshotAtom, hiddenSnapshot()]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );
    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();

    act(() => {
      store.set(snapshotAtom, visibleSnapshot({ startedAt: 2000, widgetState: "active" }));
    });

    expect(queryByTestId("sync-widget")).toBeInTheDocument();
  });

  it("reacts when Rust flips widgetVisible true → false (e.g. after dismiss settles)", () => {
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );
    expect(queryByTestId("sync-widget")).toBeInTheDocument();

    act(() => {
      store.set(snapshotAtom, hiddenSnapshot());
    });

    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();
  });

  it("reopens across sequential visible→hidden→visible transitions", () => {
    // Pins the auto-reopen behavior at the projection layer: when Rust
    // publishes a new visible snapshot after a hidden one, the widget
    // reappears — no FE-side latching state that could get stuck.
    const store = createTestStore([[snapshotAtom, visibleSnapshot({ startedAt: 1000 })]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );
    expect(queryByTestId("sync-widget")).toBeInTheDocument();
    expect(queryByTestId("sync-widget")?.dataset.startedAt).toBe("1000");

    act(() => { store.set(snapshotAtom, hiddenSnapshot({ startedAt: 1000 })); });
    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();

    act(() => { store.set(snapshotAtom, visibleSnapshot({ startedAt: 2000 })); });
    expect(queryByTestId("sync-widget")).toBeInTheDocument();
    expect(queryByTestId("sync-widget")?.dataset.startedAt).toBe("2000");

    act(() => { store.set(snapshotAtom, hiddenSnapshot({ startedAt: 2000 })); });
    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();

    act(() => { store.set(snapshotAtom, visibleSnapshot({ startedAt: 3000 })); });
    expect(queryByTestId("sync-widget")).toBeInTheDocument();
    expect(queryByTestId("sync-widget")?.dataset.startedAt).toBe("3000");
  });

  it("stays hidden when snapshot resets to EMPTY_SNAPSHOT", () => {
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );
    expect(queryByTestId("sync-widget")).toBeInTheDocument();

    act(() => { store.set(snapshotAtom, EMPTY_SNAPSHOT); });

    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();
  });

  it("stays hidden during an empty heartbeat cycle (widgetVisible=false)", () => {
    // Rust suppresses empty heartbeats by emitting a snapshot with
    // isActive=true but widgetVisible=false. The handler must honor
    // that — i.e. NOT re-show the widget just because isActive flips.
    const heartbeat = hiddenSnapshot({
      isActive: true,
      totalFiles: 0,
      completedFiles: 0,
      failedFiles: 0,
      startedAt: 2000,
      completedAt: null,
      widgetState: "active",
    });
    const store = createTestStore([[snapshotAtom, heartbeat]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );

    expect(queryByTestId("sync-widget")).not.toBeInTheDocument();
  });

  // ── Intent overlay passthrough ──────────────────────────────────
  // The handler is intentionally agnostic about intent semantics —
  // those fields are computed in Rust and rendered by the dialog.
  // We pin that the handler does not strip, default, or recompute them,
  // and that `undefined` (legacy snapshot) and an explicit value travel
  // through unchanged. The actual "X of Y" rendering test lives in
  // SyncStatusDialog.test.tsx (this test file mocks the dialog).
  it("passes intent fields through to the dialog when intentActive is true", () => {
    const snap = visibleSnapshot({
      intentTotalFiles: 100,
      intentCompletedFiles: 50,
      intentTotalBytes: 10_000_000_000,
      intentCompletedBytes: 5_000_000_000,
      intentActive: true,
    });
    const store = createTestStore([[snapshotAtom, snap]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );

    const widget = queryByTestId("sync-widget");
    expect(widget).toBeInTheDocument();
    expect(widget?.dataset.intentActive).toBe("true");
    expect(widget?.dataset.intentTotalBytes).toBe("10000000000");
    expect(widget?.dataset.intentCompletedBytes).toBe("5000000000");
  });

  it("passes undefined intent fields through when snapshot omits them", () => {
    // Legacy / pre-login snapshot shape: factory does not populate intent
    // fields, so they should arrive at the dialog as `undefined`. The
    // "undefined" string is what our mock writes when the field is absent.
    const snap = visibleSnapshot();
    expect(snap.intentActive).toBeUndefined();
    const store = createTestStore([[snapshotAtom, snap]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );

    const widget = queryByTestId("sync-widget");
    expect(widget).toBeInTheDocument();
    expect(widget?.dataset.intentActive).toBe("undefined");
    expect(widget?.dataset.intentTotalBytes).toBe("undefined");
  });

  it("keeps widget visible when Rust latches widgetVisible across a heartbeat", () => {
    // Latching is Rust-side: completed session is still visible while
    // a new empty heartbeat cycle ticks. Rust signals this by keeping
    // widgetVisible=true on both snapshots; the handler just obeys.
    const store = createTestStore([[snapshotAtom, visibleSnapshot({ startedAt: 1000 })]]);

    const { queryByTestId } = render(
      <Provider store={store}><SyncStatusHandler /></Provider>,
    );
    expect(queryByTestId("sync-widget")).toBeInTheDocument();

    const heartbeatButStillLatched = visibleSnapshot({
      isActive: true,
      totalFiles: 0,
      startedAt: 2000,
      widgetState: "completed",
    });
    act(() => { store.set(snapshotAtom, heartbeatButStillLatched); });

    expect(queryByTestId("sync-widget")).toBeInTheDocument();
  });
});

describe("SyncStatusHandler – leaving by itself", () => {
  const file = (status: FileProgress["status"], over: Partial<FileProgress> = {}) =>
    makeFileProgress("a.txt", { status, totalBytes: 10, ...over });
  const done = (over: Partial<SyncSnapshot> = {}) =>
    makeSnapshot([file("completed", { progressPercent: 100 })], {
      startedAt: 1000,
      isActive: false,
      widgetVisible: true,
      widgetState: "completed",
      statusVariant: "success",
      effectiveInProgress: false,
      effectiveCompleted: true,
      ...over,
    });
  const failed = (over: Partial<SyncSnapshot> = {}) =>
    done({ files: [file("error")], completedFiles: 0, failedFiles: 1, statusVariant: "error", ...over });

  beforeEach(() => {
    vi.useFakeTimers();
    listenHandlers.clear();
    invokeCalls.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  function mount(snapshot: SyncSnapshot) {
    const store = createTestStore([[snapshotAtom, snapshot]]);
    const { queryByTestId } = render(<Provider store={store}><SyncStatusHandler /></Provider>);
    return {
      panel: () => queryByTestId("sync-widget"),
      push: (next: SyncSnapshot) => act(() => store.set(snapshotAtom, next)),
      wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
    };
  }

  it("goes a few seconds after everything is synced, without telling Rust to forget it", () => {
    const { panel, wait } = mount(done());
    wait(SETTLED_HIDE_MS - 1);
    expect(panel()).toBeInTheDocument();
    wait(1);
    expect(panel()).toBeNull();
    // The tray and the bell still read the same snapshot.
    expect(invokeCalls.map((call) => call.cmd)).not.toContain("sp_dismiss_sync_widget");
  });

  it.each<[string, Partial<SyncSnapshot>]>([
    ["a file is waiting", { files: [file("completed"), file("pending", { path: "/b" })] }],
    ["a file is moving", { files: [file("inProgress")], effectiveInProgress: true, effectiveCompleted: false }],
    ["the next try is coming", { retryInSecs: 30 }],
    ["the next sync is being prepared", { widgetState: "preparing" }],
  ])("stays while %s", (_case, over) => {
    const { panel, wait } = mount(done(over));
    wait(SETTLED_HIDE_MS * 10);
    expect(panel()).toBeInTheDocument();
  });

  it("keeps a failure until its list has been opened and closed", () => {
    const { panel, wait } = mount(failed());
    wait(SETTLED_HIDE_MS * 10);
    expect(panel()).toBeInTheDocument();
    act(() => listClosed.call());
    wait(SETTLED_HIDE_MS);
    expect(panel()).toBeNull();
  });

  it("stays while the pointer is on it", () => {
    const { panel, wait } = mount(done());
    fireEvent.pointerOver(panel()!);
    wait(SETTLED_HIDE_MS * 2);
    expect(panel()).toBeInTheDocument();
    fireEvent.pointerOut(panel()!);
    wait(SETTLED_HIDE_MS);
    expect(panel()).toBeNull();
  });

  it("comes back with the next sync, not with an empty cycle", () => {
    const { panel, push, wait } = mount(done());
    wait(SETTLED_HIDE_MS);
    expect(panel()).toBeNull();
    push(makeSnapshot([], { startedAt: 2000, isActive: true, widgetVisible: true, widgetState: "completed" }));
    expect(panel()).toBeNull();
    push(done({ startedAt: 3000, isActive: true, files: [file("inProgress")], effectiveInProgress: true, effectiveCompleted: false, widgetState: "active" }));
    expect(panel()).toBeInTheDocument();
  });
});

describe("SyncStatusHandler – a stopped sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listenHandlers.clear();
    invokeCalls.length = 0;
  });

  it("invokes sp_dismiss_sync_widget on hcfs_sync_stopped event", async () => {
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);

    render(<Provider store={store}><SyncStatusHandler /></Provider>);

    // The handler registers listeners asynchronously inside useEffect.
    // Wait a tick for `registerTauriListeners` to attach.
    await act(async () => { await Promise.resolve(); });

    const handler = listenHandlers.get("hcfs_sync_stopped");
    expect(handler).toBeDefined();

    act(() => { handler!({ payload: null }); });

    expect(invokeCalls).toContainEqual({ cmd: "sp_dismiss_sync_widget", args: undefined });
  });
});
