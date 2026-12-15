import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);

const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, warning: toastWarning } }));

import { RemoveShareKeysDialog } from "../RemoveShareKeysDialog";

const COMMAND = "remove_account_share_keys_and_sign_out";
const ACCOUNT = "5AliceAccount";

function renderDialog() {
  const onClose = vi.fn();
  const onSignedOut = vi.fn();
  render(
    <RemoveShareKeysDialog open accountId={ACCOUNT} onClose={onClose} onSignedOut={onSignedOut} />
  );
  return { onClose, onSignedOut };
}

describe("Log out and remove share keys", () => {
  beforeEach(() => {
    tauri.reset();
    toastError.mockClear();
    toastWarning.mockClear();
  });

  it("says exactly what is removed, and nothing about drives or files going", () => {
    renderDialog();
    expect(
      screen.getByText(/removes this account's saved share link keys from this computer/)
    ).toBeInTheDocument();
    expect(screen.getByText(/The links keep working for people who have them/)).toBeInTheDocument();
    expect(screen.getByText(/unless the server can rebuild them/)).toBeInTheDocument();
    expect(screen.getByText(/Your drives, files and everything else stay as they are/)).toBeInTheDocument();
  });

  it("asks first: nothing is called until the confirm, and Cancel calls nothing", () => {
    const { onClose } = renderDialog();
    expect(tauri.core.invoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(tauri.core.invoke).not.toHaveBeenCalled();
  });

  it("calls the command for this account on confirm, then finishes the sign-out", async () => {
    tauri.onInvoke(COMMAND, () => ({ keysRemoved: true, olderKeysMayRemain: false }));
    const { onSignedOut } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /Log out and remove/ }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(tauri.core.invoke).toHaveBeenCalledWith(COMMAND, { accountId: ACCOUNT });
    expect(toastError).not.toHaveBeenCalled();
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("says older keys may remain when the server couldn't be asked", async () => {
    tauri.onInvoke(COMMAND, () => ({ keysRemoved: true, olderKeysMayRemain: true }));
    const { onSignedOut } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /Log out and remove/ }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(toastWarning).toHaveBeenCalledWith(expect.stringMatching(/may still be here/));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says removing older keys needs a connection", () => {
    renderDialog();
    expect(screen.getByText(/you need to be online to remove all of them/)).toBeInTheDocument();
  });

  it("finishes the sign-out and says so when Rust signed out but kept the keys", async () => {
    tauri.onInvoke(COMMAND, () => ({ keysRemoved: false, olderKeysMayRemain: false }));
    const { onSignedOut } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /Log out and remove/ }));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/couldn't be removed/));
  });

  it("shows Rust's sentence and stays signed in when the command is refused", async () => {
    tauri.onInvoke(COMMAND, () => {
      throw { kind: "Auth", message: "Logout failed — your session is still active." };
    });
    const { onSignedOut } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: /Log out and remove/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Logout failed — your session is still active."
    );
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
