// The `unlock_local` branch of the account recovery dialog: the server holds
// no copy of the account's key, so the user opens the one saved on this
// computer with the password it is sealed with. Rust owns every decision and
// every refusal's wording; the dialog sends the password and shows the answer.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import AccountRecoveryDialog from "../AccountRecoveryDialog";
import {
  activeRecoveryCheckAtom,
  type RecoveryCheck,
} from "@/app/lib/global-atoms/recoveryAtoms";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

const ACCOUNT = "5LocalUnlockAccount";
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ authType: "oauth", polkadotAddress: ACCOUNT }),
}));

const recoveryMocks = vi.hoisted(() => ({
  unlockWithLocalPassword: vi.fn(),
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

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

const localCheck: RecoveryCheck = {
  hasServerBlob: false,
  hasLocalMnemonic: true,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow: "unlock_local",
};

function renderDialog(bannerUp = false) {
  const store = createStore();
  store.set(activeRecoveryCheckAtom, localCheck);
  store.set(syncRequiresReauthAtom, bannerUp);
  render(
    <Provider store={store}>
      <AccountRecoveryDialog />
    </Provider>
  );
  return store;
}

function field() {
  return screen.getByPlaceholderText("Enter your password") as HTMLInputElement;
}

function typeAndUnlock(value = "legacy drive password") {
  fireEvent.change(field(), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: /^unlock$/i }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AccountRecoveryDialog — unlock with this computer's saved key", () => {
  it("asks for the password used on this computer, not a server unlock", () => {
    renderDialog();
    expect(
      screen.getByText("Enter the password you use to unlock Hippius on this computer.")
    ).toBeInTheDocument();
  });

  it("keeps the recovery seed as a way in when the password is forgotten", async () => {
    recoveryMocks.restoreWithMnemonic.mockResolvedValue({ alignPending: false });
    const store = renderDialog(true);

    fireEvent.click(screen.getByRole("button", { name: /forgot your password/i }));
    fireEvent.click(screen.getByRole("button", { name: /use your recovery seed/i }));

    expect(screen.getByText("Restore Access")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter or paste your 12-word recovery seed")).toBeInTheDocument();
    expect(recoveryMocks.unlockWithLocalPassword).not.toHaveBeenCalled();
    expect(store.get(activeRecoveryCheckAtom)).toEqual(localCheck);
  });

  it("sends the session account and the typed password, then closes and clears the banner", async () => {
    recoveryMocks.unlockWithLocalPassword.mockResolvedValue(undefined);
    const store = renderDialog(true);

    typeAndUnlock();

    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toBeNull());
    expect(recoveryMocks.unlockWithLocalPassword).toHaveBeenCalledWith(ACCOUNT, "legacy drive password");
    expect(recoveryMocks.recoverMnemonic).not.toHaveBeenCalled();
    expect(store.get(syncRequiresReauthAtom)).toBe(false);
  });

  it("shows Rust's message on a refusal and stays open", async () => {
    recoveryMocks.unlockWithLocalPassword.mockRejectedValue({
      kind: "WrongUnlockPassword",
      message: "Wrong password. Try again.",
    });
    const store = renderDialog();

    typeAndUnlock();

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong password. Try again.");
    expect(store.get(activeRecoveryCheckAtom)).toEqual(localCheck);
    expect(field().value).toBe("legacy drive password");
  });

  it("Cancel closes the dialog and leaves the banner up to reopen it", () => {
    const store = renderDialog(false);

    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

    expect(store.get(activeRecoveryCheckAtom)).toBeNull();
    expect(store.get(syncRequiresReauthAtom)).toBe(true);
    expect(recoveryMocks.unlockWithLocalPassword).not.toHaveBeenCalled();
  });
});
