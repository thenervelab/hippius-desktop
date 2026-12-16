// The gates (first password, unlock, restore, no answer from the server) are
// answered, never dropped: no Close button, and Escape or a click outside
// leaves them up. And none of them that can open on its own starts with the
// focus in a secret's field, except Unlock, which is one field and a button.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
const logout = vi.fn();
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ authType: "oauth", logout }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/app/lib/utils/recovery", () => ({
  recoverMnemonic: vi.fn(),
  restoreWithMnemonic: vi.fn(),
  checkRecoveryState: vi.fn(),
  markRecoverySkipped: vi.fn(),
  sealAndUploadMnemonic: vi.fn(),
  changeRecoveryPassword: vi.fn(),
  resetUnlockPassword: vi.fn(),
  validateRecoveryPassword: vi.fn().mockResolvedValue({
    bits: 0,
    verdict: "weak",
    label: "Weak",
    progressPercent: 0,
    hints: [],
    acceptableForSubmit: false,
  }),
}));

import AccountRecoveryDialog from "../AccountRecoveryDialog";
import SetRecoveryPasswordDialog from "../SetRecoveryPasswordDialog";
import ChangeRecoveryPasswordDialog from "../ChangeRecoveryPasswordDialog";
import { activeRecoveryCheckAtom, type RecoveryCheck } from "@/app/lib/global-atoms/recoveryAtoms";

const check = (recommendedFlow: RecoveryCheck["recommendedFlow"]): RecoveryCheck => ({
  hasServerBlob: recommendedFlow === "unlock",
  hasLocalMnemonic: false,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow,
});

function openGate(flow: RecoveryCheck["recommendedFlow"]) {
  const store = createStore();
  store.set(activeRecoveryCheckAtom, check(flow));
  render(
    <Provider store={store}>
      <AccountRecoveryDialog />
    </Provider>,
  );
  return store;
}

function tryToDrop() {
  const dialog = screen.getByRole("dialog");
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  fireEvent.keyDown(dialog, { key: "Escape" });
  // The dialog's own layer covers the page, so a click beside the card is on it.
  fireEvent.click(dialog);
  fireEvent.pointerDown(document.body);
}

beforeEach(() => vi.clearAllMocks());

describe("a recovery gate", () => {
  it.each([["unlock"], ["unknown"]] as const)(
    "signs out to the sign-in page from the link: %s",
    (flow) => {
      openGate(flow);
      fireEvent.click(screen.getByRole("button", { name: "Use a different account" }));
      expect(logout).toHaveBeenCalledWith("/login");
    },
  );

  it.each([
    ["signup", "Protect your account"],
    ["unlock", "Unlock your account"],
    ["unknown", "Check your connection"],
  ] as const)("stays up: %s", (flow, title) => {
    const store = openGate(flow);
    tryToDrop();
    expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();
    expect(store.get(activeRecoveryCheckAtom)).toEqual(check(flow));
  });

  it("stays up while restoring with the recovery seed", () => {
    const store = openGate("unlock");
    fireEvent.click(screen.getByRole("button", { name: "Forgot your password?" }));
    fireEvent.click(screen.getByRole("button", { name: "Use your recovery seed" }));
    tryToDrop();
    expect(screen.getByRole("dialog", { name: "Restore access" })).toBeInTheDocument();
    expect(store.get(activeRecoveryCheckAtom)).toEqual(check("unlock"));
  });

  it("starts Unlock in its password field", () => {
    openGate("unlock");
    expect(screen.getByPlaceholderText("Enter your unlock password")).toHaveFocus();
  });
});

describe("where a password dialog starts", () => {
  // Not a field, where typing meant for another window would land, and not a
  // link or button, which would open with a focus ring and answer to Return.
  it("is the card itself in the first password gate", () => {
    openGate("signup");
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("is the card itself in Set and Change unlock password, which can be closed", () => {
    const onOpenChange = vi.fn();
    const set = render(<SetRecoveryPasswordDialog open onOpenChange={onOpenChange} />);
    expect(screen.getByRole("dialog")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    set.unmount();

    render(<ChangeRecoveryPasswordDialog open onOpenChange={onOpenChange} />);
    expect(screen.getByRole("dialog")).toHaveFocus();
  });
});
