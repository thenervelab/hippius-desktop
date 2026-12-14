import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  HCFS_SETUP_FAILED,
  hcfsSetupFailureMessage,
  saveHcfsConfig,
} from "../hcfsConfigUtils";
import { appStore } from "@/app/lib/store/jotaiStore";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";

// The shape Rust sends for `NotReady(MasterMnemonicUnrecoverable)`: the save
// is refused because this computer's key is locked, never stored unencrypted.
const LOCKED = {
  kind: "NotReady",
  subkind: "MASTER_MNEMONIC_UNRECOVERABLE",
  message: "This computer can't open your files. Log out and sign in again to continue.",
};

describe("saveHcfsConfig", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    appStore.set(syncRequiresReauthAtom, false);
  });

  it("raises the unlock banner when Rust refuses because the key is locked", async () => {
    invokeMock.mockRejectedValue(LOCKED);
    await expect(saveHcfsConfig("5Acct", "", "pw")).rejects.toBe(LOCKED);
    expect(appStore.get(syncRequiresReauthAtom)).toBe(true);
    expect(hcfsSetupFailureMessage(LOCKED)).toBe(LOCKED.message);
  });

  it("leaves the banner alone for any other failure", async () => {
    const other = { kind: "Database", message: "disk I/O error" };
    invokeMock.mockRejectedValue(other);
    await expect(saveHcfsConfig("5Acct", "", "pw")).rejects.toBe(other);
    expect(appStore.get(syncRequiresReauthAtom)).toBe(false);
    expect(hcfsSetupFailureMessage(other)).toBe(HCFS_SETUP_FAILED);
  });

  it("does not raise the banner on success", async () => {
    invokeMock.mockResolvedValue(undefined);
    await saveHcfsConfig("5Acct", "https://x", "pw");
    expect(invokeMock).toHaveBeenCalledWith("save_hcfs_config", {
      accountId: "5Acct",
      serverUrl: "https://x",
      drivePassword: "pw",
    });
    expect(appStore.get(syncRequiresReauthAtom)).toBe(false);
  });
});
