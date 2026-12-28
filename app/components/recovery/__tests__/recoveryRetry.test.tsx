import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ authType: "oauth" }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const checkRecoveryState = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/utils/recovery", () => ({
  checkRecoveryState,
  recoverMnemonic: vi.fn(),
  restoreWithMnemonic: vi.fn(),
  markRecoverySkipped: vi.fn(),
  sealAndUploadMnemonic: vi.fn(),
  validateRecoveryPassword: vi.fn(),
}));

import AccountRecoveryDialog from "../AccountRecoveryDialog";
import { activeRecoveryCheckAtom, type RecoveryCheck } from "@/app/lib/global-atoms/recoveryAtoms";

const check = (recommendedFlow: RecoveryCheck["recommendedFlow"]): RecoveryCheck => ({
  hasServerBlob: recommendedFlow === "unlock",
  hasLocalMnemonic: false,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow,
});

// Offline, the check answers "unknown" again without failing, and the dialog
// looked as if the button had done nothing.
it("says when trying again reached nothing, and moves on when it did", async () => {
  const store = createStore();
  store.set(activeRecoveryCheckAtom, check("unknown"));
  render(
    <Provider store={store}>
      <AccountRecoveryDialog />
    </Provider>,
  );
  expect(screen.queryByRole("status")).toBeNull();

  checkRecoveryState.mockResolvedValueOnce(check("unknown"));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/^Still no answer\./)).toBeInTheDocument();

  checkRecoveryState.mockResolvedValueOnce(check("unlock"));
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Unlock your account")).toBeInTheDocument();
});
