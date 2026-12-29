// The seed copied from the backup dialog is copied by Rust, which takes it
// off the clipboard again later, also when the dialog was closed right after
// copying: closing it has nothing left to do.
import { beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn<(command: string, args?: unknown) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@/app/lib/hooks/useMainWindowCaptureProtection", () => ({ useMainWindowCaptureProtection: vi.fn() }));
vi.mock("react-intersection-observer", () => ({
  InView: ({ children }: { children: (args: { inView: boolean; ref: () => void }) => React.ReactNode }) =>
    children({ inView: true, ref: () => {} }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MnemonicBackupDialog } from "../MnemonicBackupDialog";

const PHRASE = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";
const writeText = vi.fn<(_text: string) => Promise<void>>(async () => undefined);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

async function copyIt() {
  fireEvent.click(screen.getByRole("button", { name: /Show My Recovery Seed/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy/i }));
  });
}

it("copies the seed through Rust, never the page's clipboard", async () => {
  render(<MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />);
  await copyIt();
  expect(invoke).toHaveBeenCalledWith("copy_secret_to_clipboard", { secret: PHRASE });
  expect(writeText).not.toHaveBeenCalled();
});

it("leaves the clear to Rust when the dialog is closed", async () => {
  const { rerender } = render(<MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />);
  await copyIt();
  rerender(<MnemonicBackupDialog open={false} mnemonic="" onConfirm={() => {}} />);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(writeText).not.toHaveBeenCalled();
});
