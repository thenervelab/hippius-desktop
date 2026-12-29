import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// The folder the tour kept is made after the unlock password, since a drive
// cannot upload without it. Rust decides whether there is one waiting and
// whether the account can sync yet (its own tests); this pins when the main
// window asks, and what it does with each answer.

const ipc = vi.hoisted(() => ({ create: vi.fn(), choose: vi.fn() }));
vi.mock("@/app/lib/tauri/firstFolder", () => ({
  createFirstFolder: ipc.create,
  chooseFirstFolder: ipc.choose,
}));
const auth = vi.hoisted(() => ({ authType: "oauth" as "oauth" | "mnemonic" }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account", authType: auth.authType }),
}));
// One client for the whole test, as the app's provider gives.
const queryClient = vi.hoisted(() => ({}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => queryClient }));
const mutated = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/app/lib/utils/fileMutationEvents", () => ({ notifyFilesMutated: mutated }));
const saveConfig = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/app/lib/utils/hcfsConfigUtils", () => ({ saveHcfsConfig: saveConfig }));
const opened = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/drive/openDriveFolder", () => ({ requestOpenDriveFolder: opened }));
vi.mock("@/app/components/page-sections/settings/useAddLocalFolder", () => ({
  syncAddedToast: (name: string, label: string) => ({ message: `${name} added to sync`, open: `/files/${label}` }),
}));
// The real dialog has its own tests; this one only says it is up.
vi.mock("@/app/components/page-sections/settings/HcfsSetupDialog", () => ({
  HcfsSetupDialog: ({
    open,
    onClose,
    onComplete,
  }: {
    open: boolean;
    onClose: () => void;
    onComplete: (r: { serverUrl: string; password: string }) => void;
  }) =>
    open ? (
      <div role="dialog" aria-label="Set up sync">
        <button onClick={() => onComplete({ serverUrl: "", password: "correct horse" })}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    ) : null,
}));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

import FirstFolderHost, { FIRST_FOLDER_RETRY_MS } from "../FirstFolderHost";
import { activeRecoveryCheckAtom, type RecoveryCheck } from "@/app/lib/global-atoms/recoveryAtoms";
import { syncRequiresReauthAtom, triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";

const SIGNUP: RecoveryCheck = {
  hasServerBlob: false,
  hasLocalMnemonic: false,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow: "signup",
};

let store: ReturnType<typeof createStore>;
async function mount() {
  render(
    <Provider store={store}>
      <FirstFolderHost />
    </Provider>,
  );
  await act(async () => {});
}

describe("FirstFolderHost", () => {
  beforeEach(() => {
    store = createStore();
    auth.authType = "oauth";
    ipc.create.mockReset().mockResolvedValue({ kind: "nothing" });
    ipc.choose.mockReset().mockResolvedValue(undefined);
    toasts.success.mockReset();
    toasts.error.mockReset();
    saveConfig.mockClear();
    mutated.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("adds the drive, says so with a way into it, and refreshes the drive lists", async () => {
    ipc.create.mockResolvedValue({ kind: "added", label: "Hippius Drive", name: "Hippius Drive" });
    const before = store.get(triggerSyncPathRefreshAtom);
    await mount();
    expect(toasts.success).toHaveBeenCalledWith(
      "Hippius Drive added to sync",
      expect.objectContaining({ action: expect.objectContaining({ label: "Open" }) }),
    );
    toasts.success.mock.calls[0][1].action.onClick();
    expect(opened).toHaveBeenCalledWith("/files/Hippius Drive");
    expect(store.get(triggerSyncPathRefreshAtom)).toBe(before + 1);
    expect(mutated).toHaveBeenCalled();
  });

  // An account that already has a drive, or said Not now: Rust answers
  // nothing, and nothing shows.
  it("shows nothing when nothing was waiting", async () => {
    ipc.create.mockResolvedValue({ kind: "nothing" });
    await mount();
    expect(toasts.success).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // A Google, Apple or GitHub account gets its password in the recovery
  // dialog, which opens right after the tour: the folder waits for it.
  it("waits while the recovery dialog is open, and asks again once it closes", async () => {
    store.set(activeRecoveryCheckAtom, SIGNUP);
    ipc.create.mockResolvedValue({ kind: "needsPassword" });
    await mount();
    expect(ipc.create).not.toHaveBeenCalled();

    ipc.create.mockResolvedValue({ kind: "added", label: "Hippius Drive", name: "Hippius Drive" });
    await act(async () => store.set(activeRecoveryCheckAtom, null));
    expect(ipc.create).toHaveBeenCalledTimes(1);
    expect(toasts.success).toHaveBeenCalled();
  });

  it("never asks a Google, Apple or GitHub account for a separate drive password", async () => {
    ipc.create.mockResolvedValue({ kind: "needsPassword" });
    await mount();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("waits while the app is locked", async () => {
    store.set(syncRequiresReauthAtom, true);
    ipc.create.mockResolvedValue({ kind: "nothing" });
    await mount();
    expect(ipc.create).not.toHaveBeenCalled();
    await act(async () => store.set(syncRequiresReauthAtom, false));
    expect(ipc.create).toHaveBeenCalledTimes(1);
  });

  // An access-key account has no recovery dialog to set the password in,
  // so it is asked here, as Sync a folder asks it.
  it("asks an access-key account for the drive password, then makes the drive", async () => {
    auth.authType = "mnemonic";
    ipc.create.mockResolvedValueOnce({ kind: "needsPassword" });
    await mount();
    expect(screen.getByRole("dialog", { name: "Set up sync" })).toBeInTheDocument();
    expect(ipc.create).toHaveBeenCalledTimes(1);

    ipc.create.mockResolvedValueOnce({ kind: "added", label: "Hippius Drive", name: "Hippius Drive" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(saveConfig).toHaveBeenCalledWith("5Account", "", "correct horse");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toasts.success).toHaveBeenCalled();
  });

  it("forgets the folder when the access-key account cancels the password", async () => {
    auth.authType = "mnemonic";
    ipc.create.mockResolvedValue({ kind: "needsPassword" });
    await mount();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    expect(ipc.choose).toHaveBeenCalledWith(null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the plans dialog when the plan has no room for the folder", async () => {
    ipc.create.mockResolvedValue({ kind: "storageFull" });
    await mount();
    expect(store.get(insufficientCreditsDialogOpenAtom)).toBe("folder-sync");
  });

  it("says Rust's reason when the folder cannot be used", async () => {
    ipc.create.mockRejectedValue({ kind: "Validation", message: "That folder is already synced as Work." });
    await mount();
    expect(toasts.error).toHaveBeenCalledWith("That folder is already synced as Work.");
  });

  it("tries again a little later when the drive could not be added yet", async () => {
    vi.useFakeTimers();
    ipc.create.mockResolvedValueOnce({ kind: "later" });
    await mount();
    expect(ipc.create).toHaveBeenCalledTimes(1);
    ipc.create.mockResolvedValueOnce({ kind: "added", label: "Hippius Drive", name: "Hippius Drive" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FIRST_FOLDER_RETRY_MS);
    });
    expect(ipc.create).toHaveBeenCalledTimes(2);
    expect(toasts.success).toHaveBeenCalled();
  });
});
