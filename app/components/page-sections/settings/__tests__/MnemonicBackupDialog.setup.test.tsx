// The setup step of the backup dialog: shown once, right after a Google,
// Apple or GitHub account sets its first unlock password. It opens on the
// words (the window kept out of screen capture at once), Continue waits for
// the tick, Not now is the other way out, and nothing else closes it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const invoke = vi.hoisted(() => vi.fn<(command: string, args?: unknown) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const capture = vi.hoisted(() => ({ useMainWindowCaptureProtection: vi.fn() }));
vi.mock("@/app/lib/hooks/useMainWindowCaptureProtection", () => capture);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MnemonicBackupDialog } from "../MnemonicBackupDialog";

const PHRASE = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";

function renderSetup() {
  const onConfirm = vi.fn();
  const onNotNow = vi.fn();
  const onClose = vi.fn();
  render(
    <MnemonicBackupDialog
      open
      variant="setup"
      mnemonic={PHRASE}
      onConfirm={onConfirm}
      onNotNow={onNotNow}
      onClose={onClose}
    />
  );
  return { onConfirm, onNotNow, onClose };
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  capture.useMainWindowCaptureProtection.mockClear();
});

describe("MnemonicBackupDialog, setup step", () => {
  it("opens on the words, with the window out of screen capture from the start", () => {
    renderSetup();
    expect(screen.getByRole("heading", { name: "Save your recovery seed" })).toBeInTheDocument();
    expect(screen.getByText(/these 12 words are the only way back into your files/)).toBeInTheDocument();
    // No tips step first: the words are already in the grid (blurred until Show).
    expect(screen.queryByRole("button", { name: /Show my recovery seed/i })).not.toBeInTheDocument();
    expect(screen.getByText("juliet")).toBeInTheDocument();
    expect(capture.useMainWindowCaptureProtection).toHaveBeenLastCalledWith(true);
    // Copy and the encrypted file are the backup dialog's own.
    expect(screen.getByRole("button", { name: /^Copy$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Encrypted file/ })).toBeInTheDocument();
  });

  it("keeps Continue off until I saved my recovery seed safely is ticked", () => {
    const { onConfirm } = renderSetup();
    const cont = screen.getByRole("button", { name: "Continue" });
    expect(cont).toBeDisabled();
    fireEvent.click(cont);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("checkbox", { name: "I saved my recovery seed safely" }));
    expect(cont).toBeEnabled();
    fireEvent.click(cont);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("ticks from a click on the words beside the box too", () => {
    renderSetup();
    fireEvent.click(screen.getByText("I saved my recovery seed safely"));
    expect(screen.getByRole("checkbox", { name: "I saved my recovery seed safely" })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("leaves through Not now without counting it as saved", () => {
    const { onConfirm, onNotNow } = renderSetup();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onNotNow).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("has no close button, and Escape does not skip it", () => {
    const { onConfirm, onNotNow, onClose } = renderSetup();
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(onNotNow).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("copies through Rust, which clears the clipboard later", () => {
    renderSetup();
    fireEvent.click(screen.getByRole("button", { name: /^Copy$/ }));
    expect(invoke).toHaveBeenCalledWith("copy_secret_to_clipboard", { secret: PHRASE });
  });
});

describe("MnemonicBackupDialog, Settings backup", () => {
  it("keeps its two steps and its one last button", () => {
    const onConfirm = vi.fn();
    render(<MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={onConfirm} />);
    expect(screen.getByRole("heading", { name: "Secure your recovery seed" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Show my recovery seed/i }));
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Not now" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "I have written it down" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
