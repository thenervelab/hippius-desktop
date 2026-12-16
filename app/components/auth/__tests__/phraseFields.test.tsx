import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ login: vi.fn(), isAuthenticated: false }),
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => Promise.resolve("1.0.0") }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { AccessKeyLoginForm } from "../AccessKeyLoginForm";
import { RecoverAccountDialog } from "../RecoverAccountDialog";
import { MnemonicField } from "@/app/components/recovery/_shared";

/** Words are taken exactly as typed: nothing checks, changes or fills them. */
function expectPlain(field: HTMLElement) {
  expect(field).toHaveAttribute("spellcheck", "false");
  expect(field).toHaveAttribute("autocorrect", "off");
  expect(field).toHaveAttribute("autocapitalize", "off");
  expect(field).toHaveAttribute("autocomplete", "off");
}

it("takes the words as typed in every field that asks for them", () => {
  const signIn = render(<AccessKeyLoginForm onBack={vi.fn()} />);
  expectPlain(screen.getByLabelText("Access key"));
  // Shown, it is a text field, where the system would otherwise step in.
  fireEvent.click(screen.getByRole("button", { name: "Show access key" }));
  expectPlain(screen.getByLabelText("Access key"));
  signIn.unmount();

  const recover = render(<RecoverAccountDialog open onClose={vi.fn()} />);
  expectPlain(screen.getByLabelText("Recovery seed or access key"));
  recover.unmount();

  render(<MnemonicField label="Words" value="" onChange={vi.fn()} />);
  expectPlain(screen.getByLabelText("Words"));
});
