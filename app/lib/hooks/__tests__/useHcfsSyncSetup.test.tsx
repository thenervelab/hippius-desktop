// `setupAndInitialize` resolves to `null` on failure and its callers close
// their dialog on that, so the hook itself must show what happened: a save
// refused because this computer's key is locked raises the unlock banner
// and says so; any other failure is toasted too.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

import { useHcfsSync } from "@/app/lib/hooks/useHcfsSync";
import { appStore } from "@/app/lib/store/jotaiStore";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  HCFS_SETUP_FAILED,
  HCFS_SETUP_LOCKED,
} from "@/app/lib/utils/hcfsConfigUtils";

const LOCKED = {
  kind: "NotReady",
  subkind: "MASTER_MNEMONIC_UNRECOVERABLE",
  message:
    "This computer can't open your files. Log out and sign in again to continue.",
};

async function runSetup() {
  const { result } = renderHook(() => useHcfsSync());
  let value: unknown;
  await act(async () => {
    value = await result.current.setupAndInitialize(
      "5Acct",
      "default",
      "",
      "pw",
    );
  });
  return value;
}

describe("useHcfsSync.setupAndInitialize", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    toastError.mockReset();
    appStore.set(syncRequiresReauthAtom, false);
  });

  it("raises the unlock banner and says the key is locked", async () => {
    invokeMock.mockRejectedValue(LOCKED);
    expect(await runSetup()).toBeNull();
    expect(appStore.get(syncRequiresReauthAtom)).toBe(true);
    expect(toastError).toHaveBeenCalledWith(HCFS_SETUP_LOCKED);
  });

  it("toasts any other failure without the banner", async () => {
    invokeMock.mockRejectedValue({
      kind: "Database",
      message: "disk I/O error",
    });
    expect(await runSetup()).toBeNull();
    expect(appStore.get(syncRequiresReauthAtom)).toBe(false);
    expect(toastError).toHaveBeenCalledWith(HCFS_SETUP_FAILED);
  });

  it("shows nothing on success", async () => {
    invokeMock.mockResolvedValue({
      user_id: "u",
      mnemonic: null,
      is_new_setup: true,
    });
    expect(await runSetup()).not.toBeNull();
    expect(toastError).not.toHaveBeenCalled();
    expect(appStore.get(syncRequiresReauthAtom)).toBe(false);
  });
});
