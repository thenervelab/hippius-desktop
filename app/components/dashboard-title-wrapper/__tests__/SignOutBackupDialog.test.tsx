// Sign-out asks Rust (`sign_out_check`) whether to warn first. The dialog
// shows Rust's words, offers a phrase backup or "Log out anyway", and never
// blocks sign-out.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));
// The backup dialog itself has its own tests; here it only has to open with
// the phrase and report "saved" or "closed".
vi.mock("@/components/page-sections/settings/MnemonicBackupDialog", () => ({
  MnemonicBackupDialog: (props: {
    mnemonic: string;
    onConfirm: () => void;
    onClose: () => void;
  }) => (
    <div data-testid="backup">
      <span>{props.mnemonic}</span>
      <button onClick={props.onConfirm}>saved</button>
      <button onClick={props.onClose}>closed</button>
    </div>
  ),
}));

import {
  BACKUP_BUTTON,
  LOG_OUT_ANYWAY_BUTTON,
  PHRASE_UNAVAILABLE,
  useGuardedSignOut,
} from "../SignOutBackupDialog";

const WARN = {
  backupRecommended: true,
  title: "Before you log out, back up your recovery phrase",
  message: "Rust's sentence about the way back in.",
};

function Harness({ logout }: { logout: () => void }) {
  const { requestSignOut, dialogs } = useGuardedSignOut("5Acct", logout);
  return (
    <>
      <button onClick={() => void requestSignOut()}>Log out</button>
      {dialogs}
    </>
  );
}

function answer(map: Record<string, unknown>) {
  invokeMock.mockImplementation(async (cmd: string) => {
    const v = map[cmd];
    if (v instanceof Error) throw v;
    return v;
  });
}

describe("guarded sign-out", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    toastError.mockReset();
  });

  it("signs out at once when Rust sees no risk", async () => {
    answer({
      sign_out_check: { backupRecommended: false, title: null, message: null },
    });
    const logout = vi.fn();
    render(<Harness logout={logout} />);
    fireEvent.click(screen.getByText("Log out"));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
    expect(invokeMock).toHaveBeenCalledWith("sign_out_check", {
      accountId: "5Acct",
    });
    expect(screen.queryByText(BACKUP_BUTTON)).toBeNull();
  });

  it("shows Rust's warning and still lets the user log out anyway", async () => {
    answer({ sign_out_check: WARN });
    const logout = vi.fn();
    render(<Harness logout={logout} />);
    fireEvent.click(screen.getByText("Log out"));
    expect(await screen.findByText(WARN.title)).toBeTruthy();
    expect(screen.getByText(WARN.message)).toBeTruthy();
    expect(logout).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText(LOG_OUT_ANYWAY_BUTTON));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("opens the phrase backup, and a finished backup goes on to log out", async () => {
    answer({ sign_out_check: WARN, get_drive_mnemonic: "the twelve words" });
    const logout = vi.fn();
    render(<Harness logout={logout} />);
    fireEvent.click(screen.getByText("Log out"));
    fireEvent.click(await screen.findByText(BACKUP_BUTTON));

    expect(await screen.findByTestId("backup")).toBeTruthy();
    expect(screen.getByText("the twelve words")).toBeTruthy();
    expect(logout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("saved"));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });

  it("closing the backup keeps the session", async () => {
    answer({ sign_out_check: WARN, get_drive_mnemonic: "the twelve words" });
    const logout = vi.fn();
    render(<Harness logout={logout} />);
    fireEvent.click(screen.getByText("Log out"));
    fireEvent.click(await screen.findByText(BACKUP_BUTTON));
    fireEvent.click(await screen.findByText("closed"));
    await waitFor(() => expect(screen.queryByTestId("backup")).toBeNull());
    expect(logout).not.toHaveBeenCalled();
  });

  it("says so when the phrase can't be shown, and keeps the warning", async () => {
    answer({ sign_out_check: WARN, get_drive_mnemonic: new Error("locked") });
    const logout = vi.fn();
    render(<Harness logout={logout} />);
    fireEvent.click(screen.getByText("Log out"));
    fireEvent.click(await screen.findByText(BACKUP_BUTTON));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(PHRASE_UNAVAILABLE),
    );
    expect(screen.getByText(LOG_OUT_ANYWAY_BUTTON)).toBeTruthy();
    expect(logout).not.toHaveBeenCalled();
  });

  it("never blocks sign-out when the check itself fails", async () => {
    answer({ sign_out_check: new Error("old backend") });
    const logout = vi.fn();
    render(<Harness logout={logout} />);
    fireEvent.click(screen.getByText("Log out"));
    await waitFor(() => expect(logout).toHaveBeenCalledTimes(1));
  });
});
