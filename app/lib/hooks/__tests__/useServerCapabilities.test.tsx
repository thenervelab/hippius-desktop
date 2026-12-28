// Pins that a failed capabilities fetch is asked again. The first fetch runs
// while the app starts, often before the network is up, and one failure used
// to hide Trash, its setting and the share surfaces for the whole session
// although the server has them.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { act, renderHook } from "@testing-library/react";
import { Provider, createStore } from "jotai";

const getServerCapabilities = vi.fn();
let address: string | null = "5Test";

vi.mock("@/app/lib/tauri/shares", () => ({
  getServerCapabilities: (...args: unknown[]) => getServerCapabilities(...args),
}));

vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: address }),
}));

import { CAPABILITY_RETRY_DELAYS_MS, useServerCapabilities } from "../useServerCapabilities";
import { driveTrashEnabledAtom, serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";

const SERVER = { shares: true, folder_shares: true, drive_trash: true, trash_retention_days: 30 };

function mount() {
  const store = createStore();
  const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
  const hook = renderHook(() => useServerCapabilities(), { wrapper });
  return { store, ...hook };
}

/** Let the pending promise chain of a fetch settle. */
async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useServerCapabilities", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getServerCapabilities.mockReset();
    address = "5Test";
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows Trash once a retry reaches the server after a failed first fetch", async () => {
    getServerCapabilities.mockRejectedValueOnce(new Error("error sending request")).mockResolvedValueOnce(SERVER);
    const { store } = mount();
    await settle();

    // Failed: still unknown, so every feature stays hidden and nothing is
    // turned on by guess.
    expect(store.get(serverCapabilitiesAtom)).toBeNull();
    expect(store.get(driveTrashEnabledAtom)).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CAPABILITY_RETRY_DELAYS_MS[0]);
    });
    expect(getServerCapabilities).toHaveBeenCalledTimes(2);
    expect(store.get(driveTrashEnabledAtom)).toBe(true);
  });

  it("keeps asking, further apart, until the server answers", async () => {
    getServerCapabilities.mockRejectedValue(new Error("offline"));
    mount();
    await settle();
    expect(getServerCapabilities).toHaveBeenCalledTimes(1);

    for (const [i, delay] of CAPABILITY_RETRY_DELAYS_MS.entries()) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delay - 1);
      });
      expect(getServerCapabilities).toHaveBeenCalledTimes(i + 1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(getServerCapabilities).toHaveBeenCalledTimes(i + 2);
    }
    // The last wait repeats.
    const last = CAPABILITY_RETRY_DELAYS_MS[CAPABILITY_RETRY_DELAYS_MS.length - 1];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(last);
    });
    expect(getServerCapabilities).toHaveBeenCalledTimes(CAPABILITY_RETRY_DELAYS_MS.length + 2);
  });

  it("asks at once when the computer comes back online", async () => {
    getServerCapabilities.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(SERVER);
    const { store } = mount();
    await settle();
    expect(store.get(driveTrashEnabledAtom)).toBe(false);

    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getServerCapabilities).toHaveBeenCalledTimes(2);
    expect(store.get(driveTrashEnabledAtom)).toBe(true);
  });

  it("asks once when the server answers, and not again on focus or after a while", async () => {
    getServerCapabilities.mockResolvedValue(SERVER);
    const { store } = mount();
    await settle();
    expect(store.get(driveTrashEnabledAtom)).toBe(true);

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(getServerCapabilities).toHaveBeenCalledTimes(1);
  });

  it("stops retrying after sign out and clears what it knew", async () => {
    getServerCapabilities.mockRejectedValue(new Error("offline"));
    const { store, rerender } = mount();
    await settle();

    address = null;
    rerender();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(getServerCapabilities).toHaveBeenCalledTimes(1);
    expect(store.get(serverCapabilitiesAtom)).toBeNull();
  });
});
