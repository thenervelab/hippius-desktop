// One dropped connection, one banner: the page's OfflineBanner already says
// "You're offline" whenever the computer has no connection, so the sync
// engine's own offline banner stands down then instead of saying it again
// in other words.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import { SyncConnectivityAlert, showsSyncConnectivityAlert } from "../SyncConnectivityAlert";
import { DEFAULT_SYNC_ENGINE_HEALTH, syncEngineHealthAtom, type ConnectivityStatusType } from "@/app/lib/store/syncAtoms";

const online = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/hooks/useIsOnline", () => ({ default: () => online.value, useIsOnline: () => online.value }));
const logout = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ logout }) }));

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
  logout.mockClear();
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
    expect(screen.queryByText("No connection to Hippius")).not.toBeInTheDocument();
  });

  it("draws its banner when only the engine is offline", () => {
    renderWith("network_offline");
    expect(screen.getByText("No connection to Hippius")).toBeInTheDocument();
  });

  it("keeps the server banner while the computer is offline", () => {
    online.value = false;
    renderWith("server_unreachable");
    expect(screen.getByText("Can\u2019t reach Hippius")).toBeInTheDocument();
  });

  it("offers Sign in again on an expired session, which signs out to the sign-in screen", () => {
    renderWith("auth_expired");
    fireEvent.click(screen.getByRole("button", { name: "Sign in again" }));
    expect(logout).toHaveBeenCalledWith("/login");
  });

  it("offers no button for a problem that mends by itself", () => {
    for (const status of ["server_unreachable", "degraded"] as const) {
      const { unmount } = renderWith(status);
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("never calls Hippius a sync server or says offline while the computer is online", () => {
    for (const status of ["network_offline", "server_unreachable", "auth_expired", "degraded"] as const) {
      const { container, unmount } = renderWith(status);
      expect(container.textContent).not.toMatch(/sync server|appear to be offline/i);
      unmount();
    }
  });
});
