// Every surface that shows a password or the recovery phrase in clear text
// keeps the main window out of screenshots and screen sharing while it does
// (F-26), and lets go when it hides, closes or unmounts, also after a failed
// "on". The backup dialog has its own file
// (settings/__tests__/recoveryPhraseCaptureProtection.test.tsx).

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.0.0" }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ login: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

import { MnemonicField, PasswordField } from "@/components/recovery/_shared";
import { AccessKeyLoginForm } from "@/components/auth/AccessKeyLoginForm";
import { RecoverAccountDialog } from "@/components/auth/RecoverAccountDialog";
import { HcfsSetupDialog } from "@/components/page-sections/settings/HcfsSetupDialog";
import { captureProtectionSettled } from "@/app/lib/hooks/useMainWindowCaptureProtection";

const COMMAND = "set_main_window_capture_protected";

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

function failEnable() {
  tauri.onInvoke(COMMAND, (args) => {
    if ((args as { protected: boolean }).protected) throw new Error("denied");
    return { protected: false, supported: true };
  });
}

beforeEach(() => {
  tauri.reset();
  tauri.onInvoke(COMMAND, () => ({ protected: true, supported: true }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PasswordField (every recovery and unlock dialog)", () => {
  function Field() {
    return <PasswordField label="Unlock password" value="hunter22" onChange={() => {}} />;
  }

  it("protects while the password is shown and lets go on hide", async () => {
    render(<Field />);
    await settle();
    expect(protectCalls()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    await settle();
    expect(protectCalls()).toEqual([true]);
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });

  it("lets go on unmount, also after a failed on", async () => {
    failEnable();
    const { unmount } = render(<Field />);
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    await settle();
    // The password is still shown.
    expect(screen.getByLabelText("Unlock password")).toHaveAttribute("type", "text");
    unmount();
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });
});

describe("MnemonicField (phrase typed in clear text)", () => {
  it("protects while it holds any text and lets go when emptied or unmounted", async () => {
    const { rerender, unmount } = render(
      <MnemonicField label="Recovery seed" value="" onChange={() => {}} />
    );
    await settle();
    expect(protectCalls()).toEqual([]);
    rerender(<MnemonicField label="Recovery seed" value="alpha" onChange={() => {}} />);
    await settle();
    expect(protectCalls()).toEqual([true]);
    rerender(<MnemonicField label="Recovery seed" value="" onChange={() => {}} />);
    await settle();
    expect(protectCalls()).toEqual([true, false]);
    rerender(<MnemonicField label="Recovery seed" value="alpha bravo" onChange={() => {}} />);
    await settle();
    unmount();
    await settle();
    expect(protectCalls()).toEqual([true, false, true, false]);
  });
});

describe("AccessKeyLoginForm", () => {
  it("protects while the typed access key is shown", async () => {
    const { unmount } = render(<AccessKeyLoginForm onBack={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/12-word access key/i), {
      target: { value: "alpha bravo" },
    });
    await settle();
    expect(protectCalls()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Show access key" }));
    await settle();
    expect(protectCalls()).toEqual([true]);
    fireEvent.click(screen.getByRole("button", { name: "Hide access key" }));
    await settle();
    expect(protectCalls()).toEqual([true, false]);
    fireEvent.click(screen.getByRole("button", { name: "Show access key" }));
    await settle();
    unmount();
    await settle();
    expect(protectCalls()).toEqual([true, false, true, false]);
  });
});

describe("RecoverAccountDialog", () => {
  it("protects while a pasted phrase is on screen and lets go on close, also after a failed on", async () => {
    failEnable();
    const { rerender } = render(<RecoverAccountDialog open onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/12-word recovery seed/i), {
      target: { value: "alpha bravo" },
    });
    await settle();
    expect(protectCalls()).toEqual([true]);
    rerender(<RecoverAccountDialog open={false} onClose={() => {}} />);
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });
});

describe("HcfsSetupDialog", () => {
  it("protects while either password is shown and lets go on close", async () => {
    const props = { onClose: () => {}, onComplete: () => {} };
    const { rerender } = render(<HcfsSetupDialog open {...props} />);
    await settle();
    expect(protectCalls()).toEqual([]);
    const input = screen.getByPlaceholderText("Enter a strong password");
    fireEvent.click(input.closest("div.relative")!.querySelector("button")!);
    await settle();
    expect(protectCalls()).toEqual([true]);
    rerender(<HcfsSetupDialog open={false} {...props} />);
    await settle();
    expect(protectCalls()).toEqual([true, false]);
  });
});
