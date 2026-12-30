// Click-time re-probe of the Unlock Password row.
//
// The row used to pick "Set" vs "Change Unlock Password" from a
// `hasServerBlob` read once at mount. Hippius Console can now set the
// unlock password too, so a page left open while the user finished setup
// on the console would offer "Set" — whose Rust command upserts the blob —
// over a password that already exists. The row must ask Rust again at
// click time and open the dialog for THAT answer; a failed re-probe falls
// back to the last-known state rather than blocking the user.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";

import RecoveryPhraseSettings from "../RecoveryPhraseSettings";
import type { RecoveryCheck } from "@/app/lib/global-atoms/recoveryAtoms";

const recoveryMocks = vi.hoisted(() => ({
  checkRecoveryState: vi.fn(),
}));
vi.mock("@/app/lib/utils/recovery", () => recoveryMocks);

const auth = vi.hoisted(() => ({
  authType: "oauth" as "oauth" | "mnemonic",
  polkadotAddress: null as string | null,
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({
    getMnemonic: vi.fn(),
    polkadotAddress: auth.polkadotAddress,
    authType: auth.authType,
  }),
}));

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ipc);

const backupMocks = vi.hoisted(() => ({
  getRecoverySeedBackup: vi.fn(),
  markRecoverySeedSaved: vi.fn(),
}));
vi.mock("@/app/lib/utils/recoverySeedBackup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/utils/recoverySeedBackup")>()),
  ...backupMocks,
}));

// The backup dialog is stubbed to its two ways out: this file is about what
// the row says before and after, not the dialog's own steps.
vi.mock("../MnemonicBackupDialog", () => ({
  MnemonicBackupDialog: ({
    open,
    onConfirm,
    onClose,
  }: {
    open: boolean;
    onConfirm: () => void;
    onClose?: () => void;
  }) =>
    open ? (
      <div data-testid="backup-dialog">
        <button type="button" onClick={onConfirm}>
          I have written it down
        </button>
        <button type="button" onClick={() => onClose?.()}>
          close backup
        </button>
      </div>
    ) : null,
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

// The dialogs are stubbed to a marker each: this test is about WHICH one
// opens, and the set-dialog stub exposes its `onError` so the flip after a
// refused seal can be exercised without the real form.
vi.mock("@/components/recovery/ChangeRecoveryPasswordDialog", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="change-dialog" /> : null,
}));
vi.mock("@/components/recovery/SetRecoveryPasswordDialog", () => ({
  default: ({ open, onError }: { open: boolean; onError?: () => void }) =>
    open ? (
      <div data-testid="set-dialog">
        <button type="button" onClick={() => onError?.()}>
          simulate refused seal
        </button>
      </div>
    ) : null,
}));

function check(hasServerBlob: boolean): RecoveryCheck {
  return {
    hasServerBlob,
    hasLocalMnemonic: true,
    canDecryptLocal: true,
    updatedAt: null,
    recommendedFlow: hasServerBlob ? "proceed" : "signup",
  };
}

async function renderWithNoBlobAtMount() {
  recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(false));
  render(<RecoveryPhraseSettings />);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Set Unlock Password" })
    ).toBeInTheDocument()
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  // `clearAllMocks` keeps queued `mockResolvedValueOnce` values; a case that
  // fails before consuming one would otherwise poison the next mount.
  recoveryMocks.checkRecoveryState.mockReset();
});

describe("RecoveryPhraseSettings — Unlock Password row", () => {
  it("re-probes at click time and opens the change dialog when a blob appeared since mount", async () => {
    await renderWithNoBlobAtMount();
    recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(true));

    fireEvent.click(screen.getByRole("button", { name: "Set Unlock Password" }));

    await waitFor(() =>
      expect(screen.getByTestId("change-dialog")).toBeInTheDocument()
    );
    expect(screen.queryByTestId("set-dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Change Unlock Password" })
    ).toBeInTheDocument();
    expect(recoveryMocks.checkRecoveryState).toHaveBeenCalledTimes(2);
  });

  it("opens the dialog for the last-known state when the click-time probe throws", async () => {
    await renderWithNoBlobAtMount();
    recoveryMocks.checkRecoveryState.mockRejectedValueOnce(new Error("offline"));

    fireEvent.click(screen.getByRole("button", { name: "Set Unlock Password" }));

    await waitFor(() =>
      expect(screen.getByTestId("set-dialog")).toBeInTheDocument()
    );
    expect(screen.queryByTestId("change-dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Set Unlock Password" })
    ).toBeInTheDocument();
  });

  // Offline does not throw: Rust answers `recommendedFlow: "unknown"` with
  // `hasServerBlob: false`. Reading that as "no blob" would flip a correct
  // "Change" row to "Set" and offer to overwrite the existing password.
  it("keeps the last-known state when the click-time probe answers unknown", async () => {
    recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(true));
    render(<RecoveryPhraseSettings />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Change Unlock Password" })
      ).toBeInTheDocument()
    );
    recoveryMocks.checkRecoveryState.mockResolvedValueOnce({
      hasServerBlob: false,
      hasLocalMnemonic: true,
      canDecryptLocal: true,
      updatedAt: null,
      recommendedFlow: "unknown",
    });

    fireEvent.click(screen.getByRole("button", { name: "Change Unlock Password" }));

    await waitFor(() =>
      expect(screen.getByTestId("change-dialog")).toBeInTheDocument()
    );
    expect(screen.queryByTestId("set-dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Change Unlock Password" })
    ).toBeInTheDocument();
  });

  it("flips the row to Change after the set dialog reports a refused seal", async () => {
    await renderWithNoBlobAtMount();
    recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(false));
    fireEvent.click(screen.getByRole("button", { name: "Set Unlock Password" }));
    await waitFor(() =>
      expect(screen.getByTestId("set-dialog")).toBeInTheDocument()
    );

    recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(true));
    fireEvent.click(screen.getByRole("button", { name: "simulate refused seal" }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Change Unlock Password" })
      ).toBeInTheDocument()
    );
  });
});

describe("RecoveryPhraseSettings: Recovery seed row", () => {
  // A Google, Apple or GitHub account still has its unlock password: losing
  // the seed alone loses nothing, so the row says what the seed is for.
  it("tells a sign-in account the seed opens its files if the password is forgotten", async () => {
    auth.authType = "oauth";
    recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(true));
    render(<RecoveryPhraseSettings />);
    expect(await screen.findByText("Opens your files if you forget your unlock password.")).toBeInTheDocument();
  });

  it("tells an access-key account the seed is its access key", async () => {
    auth.authType = "mnemonic";
    try {
      recoveryMocks.checkRecoveryState.mockResolvedValueOnce(check(true));
      render(<RecoveryPhraseSettings />);
      expect(await screen.findByText(/It is also your access key/)).toBeInTheDocument();
    } finally {
      auth.authType = "oauth";
    }
  });
});

describe("RecoveryPhraseSettings: whether the seed was saved", () => {
  const ADDRESS = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";
  // Mid-day UTC, so the date reads the same in every time zone.
  const DEC_3 = Date.UTC(2026, 11, 3, 12);

  beforeEach(() => {
    auth.authType = "oauth";
    auth.polkadotAddress = ADDRESS;
    recoveryMocks.checkRecoveryState.mockResolvedValue(check(true));
    ipc.invoke.mockResolvedValue("alpha bravo charlie");
  });

  afterEach(() => {
    auth.polkadotAddress = null;
    auth.authType = "oauth";
  });

  it("says Not saved yet and makes Back up now the main button", async () => {
    backupMocks.getRecoverySeedBackup.mockResolvedValue({ savedAt: null });
    render(<RecoveryPhraseSettings />);

    expect(
      await screen.findByText(/^Not saved yet\. It opens your files if you forget your unlock password\.$/)
    ).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Back up recovery seed" });
    expect(button).toHaveTextContent("Back up now");
    expect(backupMocks.getRecoverySeedBackup).toHaveBeenCalledWith(ADDRESS);
  });

  it("says when it was saved", async () => {
    backupMocks.getRecoverySeedBackup.mockResolvedValue({ savedAt: DEC_3 });
    render(<RecoveryPhraseSettings />);

    expect(await screen.findByText(/^Saved on .*2026\. It opens your files/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back up recovery seed" })).toHaveTextContent(/^Back up$/);
  });

  it("claims neither while Rust cannot answer", async () => {
    backupMocks.getRecoverySeedBackup.mockRejectedValue({ kind: "Database", message: "locked" });
    render(<RecoveryPhraseSettings />);

    expect(
      await screen.findByText("Opens your files if you forget your unlock password.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/Not saved yet|Saved on/)).not.toBeInTheDocument();
  });

  it("records the save only when the dialog is finished with I have written it down", async () => {
    backupMocks.getRecoverySeedBackup.mockResolvedValue({ savedAt: null });
    backupMocks.markRecoverySeedSaved.mockResolvedValue({ savedAt: DEC_3 });
    render(<RecoveryPhraseSettings />);
    await screen.findByText(/^Not saved yet/);

    // Closed without the last button: nothing is recorded.
    fireEvent.click(screen.getByRole("button", { name: "Back up recovery seed" }));
    fireEvent.click(await screen.findByRole("button", { name: "close backup" }));
    expect(backupMocks.markRecoverySeedSaved).not.toHaveBeenCalled();
    expect(screen.getByText(/^Not saved yet/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back up recovery seed" }));
    fireEvent.click(await screen.findByRole("button", { name: "I have written it down" }));

    await waitFor(() => expect(backupMocks.markRecoverySeedSaved).toHaveBeenCalledWith(ADDRESS));
    expect(await screen.findByText(/^Saved on .*2026\./)).toBeInTheDocument();
    expect(screen.queryByTestId("backup-dialog")).not.toBeInTheDocument();
  });

  it("leaves an access-key account as it was: no saved state, nothing recorded", async () => {
    auth.authType = "mnemonic";
    render(<RecoveryPhraseSettings />);

    expect(await screen.findByText(/It is also your access key/)).toBeInTheDocument();
    expect(backupMocks.getRecoverySeedBackup).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Back up recovery seed" })).toHaveTextContent(/^Back up$/);

    fireEvent.click(screen.getByRole("button", { name: "Back up recovery seed" }));
    fireEvent.click(await screen.findByRole("button", { name: "I have written it down" }));
    expect(backupMocks.markRecoverySeedSaved).not.toHaveBeenCalled();
  });
});
