// Signup-branch behavior after a refused seal.
//
// Rust's `seal_and_upload_mnemonic` now re-probes the server right before
// its POST and refuses when an unlock password already exists (Hippius
// Console can set one while this dialog is open). The branch must show
// that refusal readably and re-run the Rust recovery check so the dialog
// routes to Unlock, instead of leaving the user on a "Create Password"
// form that can never succeed.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import AccountRecoveryDialog from "../AccountRecoveryDialog";
import {
  activeRecoveryCheckAtom,
  type RecoveryCheck,
} from "@/app/lib/global-atoms/recoveryAtoms";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const wallet = vi.hoisted(() => ({
  authType: "oauth" as "oauth" | "mnemonic",
  getMnemonic: vi.fn(),
  address: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty",
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({
    authType: wallet.authType,
    getMnemonic: wallet.getMnemonic,
    polkadotAddress: wallet.address,
    logout: vi.fn(),
  }),
}));
const ADDRESS = wallet.address;

const backupMocks = vi.hoisted(() => ({ markRecoverySeedSaved: vi.fn() }));
vi.mock("@/app/lib/utils/recoverySeedBackup", () => backupMocks);
vi.mock("@/app/lib/hooks/useMainWindowCaptureProtection", () => ({
  useMainWindowCaptureProtection: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const recoveryMocks = vi.hoisted(() => ({
  recoverMnemonic: vi.fn(),
  restoreWithMnemonic: vi.fn(),
  checkRecoveryState: vi.fn(),
  markRecoverySkipped: vi.fn(),
  sealAndUploadMnemonic: vi.fn(),
  validateRecoveryPassword: vi.fn(),
}));
vi.mock("@/app/lib/utils/recovery", () => recoveryMocks);

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import { toast } from "sonner";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

const signupCheck: RecoveryCheck = {
  hasServerBlob: false,
  hasLocalMnemonic: false,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow: "signup",
};

const unlockCheck: RecoveryCheck = {
  hasServerBlob: true,
  hasLocalMnemonic: false,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow: "unlock",
};

const ALREADY_SET = {
  kind: "Validation",
  message:
    "An unlock password is already set for this account, maybe on the web or on another device. Unlock with that password instead of creating a new one.",
};

const STRONG = "correct horse battery staple extra";

function renderSignupDialog() {
  const store = createStore();
  store.set(activeRecoveryCheckAtom, signupCheck);
  render(
    <Provider store={store}>
      <AccountRecoveryDialog />
    </Provider>
  );
  return store;
}

async function fillAndSave() {
  fireEvent.change(screen.getByPlaceholderText("Create a strong password"), {
    target: { value: STRONG },
  });
  fireEvent.change(screen.getByPlaceholderText("Confirm your password"), {
    target: { value: STRONG },
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /save password/i })).not.toBeDisabled()
  );
  fireEvent.click(screen.getByRole("button", { name: /save password/i }));
}

beforeEach(() => {
  vi.clearAllMocks();
  recoveryMocks.validateRecoveryPassword.mockResolvedValue({
    bits: 80,
    verdict: "strong",
    label: "Strong",
    progressPercent: 100,
    hints: [],
    acceptableForSubmit: true,
  });
});

describe("AccountRecoveryDialog — Signup branch after a refused seal", () => {
  it("shows the Rust refusal and re-routes to Unlock when the re-check says a blob exists", async () => {
    recoveryMocks.sealAndUploadMnemonic.mockRejectedValue(ALREADY_SET);
    recoveryMocks.checkRecoveryState.mockResolvedValue(unlockCheck);
    const store = renderSignupDialog();

    await fillAndSave();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("already set for this account")
      )
    );
    await waitFor(() =>
      expect(store.get(activeRecoveryCheckAtom)).toEqual(unlockCheck)
    );
    expect(
      screen.getByPlaceholderText("Enter your unlock password")
    ).toBeInTheDocument();
    expect(recoveryMocks.sealAndUploadMnemonic).toHaveBeenCalledTimes(1);
  });

  // A failed pre-POST probe is refused with a non-Validation kind. The
  // re-check must run for that too, so a device that is really offline
  // lands on the connection-retry branch instead of a form that can never
  // succeed.
  it("re-checks after a non-Validation refusal and routes to the retry branch on unknown", async () => {
    recoveryMocks.sealAndUploadMnemonic.mockRejectedValue({
      kind: "Hcfs",
      message:
        "HCFS client error: Could not check whether this account already has an unlock password. Check your connection and try again.",
    });
    const unknownCheck: RecoveryCheck = {
      hasServerBlob: false,
      hasLocalMnemonic: false,
      canDecryptLocal: false,
      updatedAt: null,
      recommendedFlow: "unknown",
    };
    recoveryMocks.checkRecoveryState.mockResolvedValue(unknownCheck);
    const store = renderSignupDialog();

    await fillAndSave();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining("Check your connection")
      )
    );
    await waitFor(() =>
      expect(store.get(activeRecoveryCheckAtom)).toEqual(unknownCheck)
    );
    expect(screen.getByText("Check your connection")).toBeInTheDocument();
    expect(
      screen.queryByPlaceholderText("Create a strong password")
    ).not.toBeInTheDocument();
  });

  it("stays on Signup when the re-check itself fails", async () => {
    recoveryMocks.sealAndUploadMnemonic.mockRejectedValue(ALREADY_SET);
    recoveryMocks.checkRecoveryState.mockRejectedValue(new Error("offline"));
    const store = renderSignupDialog();

    await fillAndSave();

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /save password/i })).not.toBeDisabled()
    );
    expect(store.get(activeRecoveryCheckAtom)).toEqual(signupCheck);
    expect(
      screen.getByPlaceholderText("Create a strong password")
    ).toBeInTheDocument();
  });
});

describe("AccountRecoveryDialog — the seed, once, after the first password", () => {
  const PHRASE = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";

  beforeEach(() => {
    wallet.authType = "oauth";
    wallet.getMnemonic.mockReset();
    backupMocks.markRecoverySeedSaved.mockReset();
    backupMocks.markRecoverySeedSaved.mockResolvedValue({ savedAt: 1 });
    recoveryMocks.sealAndUploadMnemonic.mockResolvedValue(undefined);
  });

  it("says the seed comes next", () => {
    renderSignupDialog();
    expect(screen.getByText(/You'll see the seed next/)).toBeInTheDocument();
  });

  it("shows the seed after the password is saved, and records it as saved on Continue", async () => {
    wallet.getMnemonic.mockResolvedValue(PHRASE);
    const store = renderSignupDialog();
    await fillAndSave();

    expect(await screen.findByRole("heading", { name: "Save your recovery seed" })).toBeInTheDocument();
    expect(screen.getByText("juliet")).toBeInTheDocument();
    // Still the setup gate: the password is set, the seed step is up.
    expect(store.get(activeRecoveryCheckAtom)).toEqual(signupCheck);

    fireEvent.click(screen.getByRole("checkbox", { name: "I saved my recovery seed safely" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(backupMocks.markRecoverySeedSaved).toHaveBeenCalledWith(ADDRESS);
    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toBeNull());
    expect(screen.queryByText("juliet")).not.toBeInTheDocument();
  });

  it("goes on without recording anything on Not now", async () => {
    wallet.getMnemonic.mockResolvedValue(PHRASE);
    const store = renderSignupDialog();
    await fillAndSave();

    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toBeNull());
    expect(backupMocks.markRecoverySeedSaved).not.toHaveBeenCalled();
  });

  it("does not hold up setup when recording the save fails", async () => {
    wallet.getMnemonic.mockResolvedValue(PHRASE);
    backupMocks.markRecoverySeedSaved.mockRejectedValue({ kind: "Database", message: "locked" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = renderSignupDialog();
    await fillAndSave();

    fireEvent.click(await screen.findByRole("checkbox", { name: "I saved my recovery seed safely" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toBeNull());
    // The warning names the failure, never the words.
    await waitFor(() => expect(warn).toHaveBeenCalled());
    for (const call of warn.mock.calls) expect(JSON.stringify(call)).not.toContain("juliet");
    warn.mockRestore();
  });

  it("goes straight on when the seed cannot be read", async () => {
    wallet.getMnemonic.mockResolvedValue(null);
    const store = renderSignupDialog();
    await fillAndSave();

    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toBeNull());
    expect(screen.queryByRole("heading", { name: "Save your recovery seed" })).not.toBeInTheDocument();
  });

  it("never shows it to an access-key account, which typed it to sign in", async () => {
    wallet.authType = "mnemonic";
    const store = renderSignupDialog();
    expect(screen.queryByText(/You'll see the seed next/)).not.toBeInTheDocument();
    await fillAndSave();

    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toBeNull());
    expect(wallet.getMnemonic).not.toHaveBeenCalled();
  });
});
