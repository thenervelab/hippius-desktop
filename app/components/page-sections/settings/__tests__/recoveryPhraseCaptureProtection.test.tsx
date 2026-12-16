// While the recovery phrase can be on screen, the main window is kept out of
// screenshots and screen sharing (F-26): the backup dialog asks Rust on its
// reveal step, and lets go on close, on unmount and after a failed "on".

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);

const walletMocks = vi.hoisted(() => ({ getMnemonic: vi.fn() }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({
    getMnemonic: walletMocks.getMnemonic,
    polkadotAddress: null,
    authType: "oauth",
  }),
}));
vi.mock("@/app/lib/utils/recovery", () => ({
  checkRecoveryState: vi.fn().mockResolvedValue({
    hasServerBlob: true,
    hasLocalMnemonic: true,
    canDecryptLocal: true,
    updatedAt: null,
    recommendedFlow: "proceed",
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("react-intersection-observer", () => ({
  InView: ({
    children,
  }: {
    children: (args: {
      inView: boolean;
      ref: (node?: Element | null) => void;
    }) => React.ReactNode;
  }) => children({ inView: true, ref: () => {} }),
}));
vi.mock("@/components/recovery/ChangeRecoveryPasswordDialog", () => ({
  default: () => null,
}));
vi.mock("@/components/recovery/SetRecoveryPasswordDialog", () => ({
  default: () => null,
}));

import RecoveryPhraseSettings from "../RecoveryPhraseSettings";
import { MnemonicBackupDialog } from "../MnemonicBackupDialog";
import { captureProtectionSettled } from "@/app/lib/hooks/useMainWindowCaptureProtection";

const COMMAND = "set_main_window_capture_protected";
const PHRASE =
  "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";

function protectCalls(): boolean[] {
  return tauri.core.invoke.mock.calls
    .filter(([cmd]) => cmd === COMMAND)
    .map(([, args]) => (args as { protected: boolean }).protected);
}

async function settle() {
  await act(async () => {
    await captureProtectionSettled();
  });
}

function toRevealStep() {
  fireEvent.click(
    screen.getByRole("button", { name: /Show My Recovery Seed/i })
  );
}

beforeEach(() => {
  tauri.reset();
  tauri.onInvoke(COMMAND, () => ({ protected: true, supported: true }));
  walletMocks.getMnemonic.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MnemonicBackupDialog capture protection", () => {
  it("protects the window on the reveal step only, and lets go on close", async () => {
    const { rerender } = render(
      <MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />
    );
    await settle();
    // The warning step holds no phrase.
    expect(protectCalls()).toEqual([]);

    toRevealStep();
    await settle();
    expect(protectCalls()).toEqual([true]);

    rerender(
      <MnemonicBackupDialog open={false} mnemonic={PHRASE} onConfirm={() => {}} />
    );
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });

  it("lets go on unmount", async () => {
    const { unmount } = render(
      <MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />
    );
    toRevealStep();
    await settle();
    unmount();
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });

  it("still shows the phrase after a failed on, and lets go on close", async () => {
    tauri.onInvoke(COMMAND, (args) => {
      if ((args as { protected: boolean }).protected) throw new Error("denied");
      return { protected: false, supported: true };
    });
    const { rerender } = render(
      <MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />
    );
    toRevealStep();
    await settle();
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(console.warn).toHaveBeenCalled();

    rerender(
      <MnemonicBackupDialog open={false} mnemonic={PHRASE} onConfirm={() => {}} />
    );
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });
});

describe("RecoveryPhraseSettings capture protection", () => {
  it("protects the window while the backed-up phrase is shown and lets go when it is confirmed", async () => {
    walletMocks.getMnemonic.mockResolvedValue(PHRASE);
    render(<RecoveryPhraseSettings />);

    fireEvent.click(
      screen.getByRole("button", { name: "Back Up Recovery Seed" })
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Show My Recovery Seed/i })
      ).toBeInTheDocument()
    );
    toRevealStep();
    await settle();
    expect(protectCalls()).toEqual([true]);

    fireEvent.click(screen.getByRole("button", { name: "I Have Written It Down" }));
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });

  it("lets go when the settings page unmounts with the phrase up", async () => {
    walletMocks.getMnemonic.mockResolvedValue(PHRASE);
    const { unmount } = render(<RecoveryPhraseSettings />);
    fireEvent.click(
      screen.getByRole("button", { name: "Back Up Recovery Seed" })
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Show My Recovery Seed/i })
      ).toBeInTheDocument()
    );
    toRevealStep();
    await settle();
    unmount();
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });
});
