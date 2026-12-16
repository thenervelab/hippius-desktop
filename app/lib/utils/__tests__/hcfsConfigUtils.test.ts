import { describe, it, expect, vi, beforeEach } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  HCFS_SETUP_FAILED,
  HCFS_SETUP_LOCKED,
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
    // Points at Unlock, never Rust's shared "sign in again" line.
    expect(hcfsSetupFailureMessage(LOCKED)).toBe(HCFS_SETUP_LOCKED);
    expect(hcfsSetupFailureMessage(LOCKED)).not.toMatch(/sign in again/i);
  });

  it("leaves the banner alone for any other failure", async () => {
    const other = { kind: "Database", message: "disk I/O error" };
    invokeMock.mockRejectedValue(other);
    await expect(saveHcfsConfig("5Acct", "", "pw")).rejects.toBe(other);
    expect(appStore.get(syncRequiresReauthAtom)).toBe(false);
    expect(hcfsSetupFailureMessage(other)).toBe(HCFS_SETUP_FAILED);
  });

  it("shows Rust's own sentence for a refused password, without the banner", async () => {
    const refused = {
      kind: "Validation",
      message:
        "Enter the password you already use to unlock Hippius on this computer. Nothing was changed.",
    };
    invokeMock.mockRejectedValue(refused);
    await expect(saveHcfsConfig("5Acct", "", "pw")).rejects.toBe(refused);
    expect(appStore.get(syncRequiresReauthAtom)).toBe(false);
    expect(hcfsSetupFailureMessage(refused)).toBe(refused.message);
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
