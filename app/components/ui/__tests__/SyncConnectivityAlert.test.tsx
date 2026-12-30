// One dropped connection, one banner: the page's OfflineBanner already says
// "You're offline" whenever the computer has no connection, so the sync
// engine's own offline banner stands down then instead of saying it again
// in other words.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import { SyncConnectivityAlert, showsSyncConnectivityAlert } from "../SyncConnectivityAlert";
import { DEFAULT_SYNC_ENGINE_HEALTH, syncEngineHealthAtom, type ConnectivityStatusType } from "@/app/lib/store/syncAtoms";

const online = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/hooks/useIsOnline", () => ({ default: () => online.value, useIsOnline: () => online.value }));

function renderWith(status: ConnectivityStatusType) {
  const store = createStore();
  store.set(syncEngineHealthAtom, { ...DEFAULT_SYNC_ENGINE_HEALTH, status });
  return render(
    <Provider store={store}>
      <SyncConnectivityAlert />
    </Provider>,
  );
}

beforeEach(() => {
  online.value = true;
});

describe("showsSyncConnectivityAlert", () => {
  it("leaves an offline computer to the page's offline banner", () => {
    expect(showsSyncConnectivityAlert("network_offline", true, false)).toBe(false);
  });

  it("still says the engine is offline while the computer reports a connection", () => {
    expect(showsSyncConnectivityAlert("network_offline", true, true)).toBe(true);
  });

  it("says the other problems whatever the computer reports", () => {
    for (const status of ["server_unreachable", "auth_expired", "degraded"] as const) {
      expect(showsSyncConnectivityAlert(status, true, false)).toBe(true);
    }
  });

  it("says nothing while connected or with no synced folder", () => {
    expect(showsSyncConnectivityAlert("connected", true, true)).toBe(false);
    expect(showsSyncConnectivityAlert("server_unreachable", false, true)).toBe(false);
  });
});

describe("SyncConnectivityAlert", () => {
  it("draws nothing for an engine offline while the computer is offline", () => {
    online.value = false;
    renderWith("network_offline");
    expect(screen.queryByText("You appear to be offline")).not.toBeInTheDocument();
  });

  it("draws its banner when only the engine is offline", () => {
    renderWith("network_offline");
    expect(screen.getByText("You appear to be offline")).toBeInTheDocument();
  });

  it("keeps the server banner while the computer is offline", () => {
    online.value = false;
    renderWith("server_unreachable");
    expect(screen.getByText("Sync server unreachable")).toBeInTheDocument();
  });
});
