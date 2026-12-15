import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore, type WritableAtom } from "jotai";
import SyncStatusHandler from "../SyncStatusHandler";
import { snapshotAtom } from "@/lib/hooks/useSyncSnapshot";
import { makeSnapshot } from "@/lib/test-utils/syncSnapshotFactory";
import { EMPTY_SNAPSHOT, type SyncSnapshot } from "@/lib/types/syncSnapshot";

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
// through. `data-minimized` lets us assert the collapse/expand wiring
// (✕ → minimize, ring click → expand) without depending on the real
// SyncStatusMini visuals. Rendering of the actual "X of Y" line is
// verified directly against SyncStatusDialog in `SyncStatusDialog.test.tsx`.
const mockOnClose = vi.fn();
const mockOnExpand = vi.fn();
vi.mock("../SyncStatusDialog", () => ({
  default: ({ snapshot, open, minimized, onClose, onExpand }: {
    snapshot: SyncSnapshot;
    open: boolean;
    minimized?: boolean;
    onClose: () => void;
    onExpand?: () => void;
  }) => {
    mockOnClose.mockImplementation(onClose);
    mockOnExpand.mockImplementation(onExpand ?? (() => {}));
    return open ? (
      <div
        data-testid="sync-widget"
        data-minimized={String(Boolean(minimized))}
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

describe("SyncStatusHandler – user actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listenHandlers.clear();
    invokeCalls.length = 0;
  });

  // Both hosts, as the app mounts them: the panel at the bottom right of the
  // page and the ring in the sidebar. They share one flag, so exactly one of
  // them is on screen.
  function renderBothHosts(store: ReturnType<typeof createTestStore>) {
    const { getByTestId } = render(
      <Provider store={store}>
        <div data-testid="page"><SyncStatusHandler /></div>
        <div data-testid="sidebar"><SyncStatusHandler host="sidebar" /></div>
      </Provider>,
    );
    const shown = (host: "page" | "sidebar") =>
      within(getByTestId(host)).queryByTestId("sync-widget");
    return {
      expectPanel: () => {
        expect(shown("page")?.dataset.minimized).toBe("false");
        expect(shown("sidebar")).toBeNull();
      },
      expectRing: () => {
        expect(shown("page")).toBeNull();
        expect(shown("sidebar")?.dataset.minimized).toBe("true");
      },
    };
  }

  it("swaps the panel for the sidebar's ring (no dismiss) when the user clicks ✕", () => {
    // The ✕ must NOT call sp_dismiss_sync_widget: the status stays reachable,
    // as the ring above the account row.
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);
    const { expectPanel, expectRing } = renderBothHosts(store);
    expectPanel();

    act(() => { mockOnClose(); });

    expectRing();
    expect(invokeCalls).not.toContainEqual({
      cmd: "sp_dismiss_sync_widget",
      args: undefined,
    });
  });

  it("brings the panel back when the user clicks the ring", () => {
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);
    const { expectPanel, expectRing } = renderBothHosts(store);

    act(() => { mockOnClose(); });
    expectRing();

    act(() => { mockOnExpand(); });
    expectPanel();
  });

  it("brings the panel back when a new sync session starts", () => {
    // Closing it once must not shrink every future sync: a snapshot with a
    // new startedAt opens the panel again.
    const store = createTestStore([
      [snapshotAtom, visibleSnapshot({ startedAt: 1000 })],
    ]);
    const { expectPanel, expectRing } = renderBothHosts(store);

    act(() => { mockOnClose(); });
    expectRing();

    act(() => {
      store.set(snapshotAtom, visibleSnapshot({ startedAt: 2000, widgetState: "active" }));
    });

    expectPanel();
  });

  it("dismisses once on hcfs_sync_stopped with both hosts mounted", async () => {
    const store = createTestStore([[snapshotAtom, visibleSnapshot()]]);
    renderBothHosts(store);
    await act(async () => { await Promise.resolve(); });

    act(() => { listenHandlers.get("hcfs_sync_stopped")!({ payload: null }); });

    expect(invokeCalls.filter((call) => call.cmd === "sp_dismiss_sync_widget")).toHaveLength(1);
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
