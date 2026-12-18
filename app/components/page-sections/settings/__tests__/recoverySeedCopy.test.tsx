// The seed copied from the backup dialog leaves the clipboard after 30
// seconds, also when the dialog was closed right after copying.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app/lib/hooks/useMainWindowCaptureProtection", () => ({ useMainWindowCaptureProtection: vi.fn() }));
vi.mock("react-intersection-observer", () => ({
  InView: ({ children }: { children: (args: { inView: boolean; ref: () => void }) => React.ReactNode }) =>
    children({ inView: true, ref: () => {} }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MnemonicBackupDialog } from "../MnemonicBackupDialog";
import { COPIED_SECRET_TTL_MS } from "@/app/lib/utils/copiedSecret";

const PHRASE = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";
const writeText = vi.fn<(_text: string) => Promise<void>>(async () => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => vi.useRealTimers());

async function copyIt() {
  fireEvent.click(screen.getByRole("button", { name: /Show My Recovery Seed/i }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /copy/i }));
  });
  expect(writeText).toHaveBeenLastCalledWith(PHRASE);
}

const passTheWait = () => act(() => vi.advanceTimersByTimeAsync(COPIED_SECRET_TTL_MS));

it("is cleared when the dialog was closed", async () => {
  const { rerender } = render(<MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />);
  await copyIt();
  rerender(<MnemonicBackupDialog open={false} mnemonic="" onConfirm={() => {}} />);
  expect(writeText).toHaveBeenCalledTimes(1);
  await passTheWait();
  expect(writeText).toHaveBeenLastCalledWith("");
});

it("is cleared when the page behind the dialog is gone", async () => {
  const { unmount } = render(<MnemonicBackupDialog open mnemonic={PHRASE} onConfirm={() => {}} />);
  await copyIt();
  unmount();
  await passTheWait();
  expect(writeText).toHaveBeenLastCalledWith("");
});
