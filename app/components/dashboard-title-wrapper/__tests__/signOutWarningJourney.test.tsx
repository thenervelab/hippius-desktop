// Journey: Log out from the account menu when Rust says the recovery phrase
// should be backed up first (`sign_out_check`).
//
// The real tree: `WalletAuthProvider` (session from `restore_session`, the
// real `logout` → `logout_full`), the real `ProfileCard` menu, the real
// `useGuardedSignOut` warning and the real `MnemonicBackupDialog`. Only the
// Tauri boundary is mocked, plus the provider's tray/sync-start hooks
// (`useTraySync`, `useHcfsSync`), which build the tray and start sync and play
// no part in signing out. The narrower `SignOutBackupDialog.test.tsx` drives
// the hook through a harness with a stub backup dialog.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider } from "jotai";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/app/lib/hooks/useTraySync", () => ({
  useTrayInit: vi.fn(),
  clearLoginStatusCache: vi.fn(),
}));
vi.mock("@/app/lib/hooks/useHcfsSync", () => ({
  tryAutoInitSync: vi.fn().mockResolvedValue(true),
}));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { WalletAuthProvider } from "@/app/lib/wallet-auth-context";
import { AppThemeProvider } from "@/app/lib/theme-context";
import { appStore } from "@/app/lib/store/jotaiStore";
import ProfileCard from "../ProfileCard";

const ACCOUNT = "5SignOutJourneyAccount";
const PHRASE =
  "abandon ability able about above absent absorb abstract absurd abuse access accident";
const WARN = {
  backupRecommended: true,
  title: "Before you log out, back up your recovery phrase",
  message:
    "This computer holds the only copy of your key. Without the phrase you cannot get back in.",
};

function signedIn() {
  tauri.onInvoke("restore_session", () => ({
    authenticated: true,
    substrateAddress: ACCOUNT,
    authType: "oauth",
    oauthSession: {
      token: "t",
      substrateAddress: ACCOUNT,
      provider: "google",
      email: "someone@example.com",
    },
    logoutTimeMs: null,
    shouldClearOauth: false,
    needsSyncMnemonic: false,
    redirectTo: null,
    syncRequiresReauth: false,
  }));
}

function calls(command: string) {
  return tauri.core.invoke.mock.calls.filter(([c]) => c === command);
}

async function renderMenu() {
  render(
    <Provider store={appStore}>
      <AppThemeProvider>
        <WalletAuthProvider>
          <ProfileCard />
        </WalletAuthProvider>
      </AppThemeProvider>
    </Provider>,
  );
  // The card renders once the session restore has handed it the account.
  return await screen.findByRole("button", { name: "Open account menu" });
}

async function clickLogOut() {
  const trigger = await renderMenu();
  // Radix opens its menu on Enter (jsdom's pointer events carry no button).
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "Enter" });
  });
  const item = await screen.findByRole("menuitem", { name: "Log out" });
  await act(async () => {
    fireEvent.click(item);
  });
}

async function click(name: string | RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

/** Signed out the way the app does it: Rust's `logout_full` for this account,
 *  and the webview drops the session, so the account card goes. */
async function expectSignedOut() {
  await waitFor(() =>
    expect(calls("logout_full")).toEqual([["logout_full", { accountId: ACCOUNT }]]),
  );
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Open account menu" })).toBeNull(),
  );
}

beforeEach(() => {
  tauri.reset();
  vi.clearAllMocks();
  localStorage.clear();
  // jsdom ships no matchMedia; the theme context resolves "system" with it.
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  signedIn();
  tauri.onInvoke("stop_sync", () => null);
  tauri.onInvoke("current_release_channel", () => "production");
  tauri.onInvoke("logout_full", () => null);
  tauri.onInvoke("get_drive_mnemonic", () => PHRASE);
  tauri.onInvoke("set_main_window_capture_protected", () => ({
    protected: true,
    supported: true,
  }));
});

describe("Log out with Rust's backup warning", () => {
  it("warns, shows the phrase in the real backup dialog, and signs out once it is written down", async () => {
    tauri.onInvoke("sign_out_check", () => WARN);

    await clickLogOut();

    // Rust's warning, in Rust's words; nothing signed out yet.
    expect(await screen.findByText(WARN.title)).toBeInTheDocument();
    expect(screen.getByText(WARN.message)).toBeInTheDocument();
    expect(calls("sign_out_check")).toEqual([["sign_out_check", { accountId: ACCOUNT }]]);
    expect(calls("logout_full")).toHaveLength(0);

    await click("Back up recovery phrase");
    expect(calls("get_drive_mnemonic")).toEqual([["get_drive_mnemonic", { accountId: ACCOUNT }]]);

    // The real backup dialog: the warning step first, then the phrase.
    expect(await screen.findByText("Secure Your Recovery Seed")).toBeInTheDocument();
    expect(screen.queryByText(WARN.title)).toBeNull();
    expect(calls("logout_full")).toHaveLength(0);
    await click("I Understand, Show My Recovery Seed");
    expect(await screen.findByText("Your Recovery Seed")).toBeInTheDocument();
    for (const word of PHRASE.split(" ")) {
      expect(screen.getByText(word)).toBeInTheDocument();
    }
    expect(calls("logout_full")).toHaveLength(0);

    await click("I Have Written It Down");
    await expectSignedOut();
  });

  it("Log out anyway signs out without a backup", async () => {
    tauri.onInvoke("sign_out_check", () => WARN);

    await clickLogOut();
    expect(await screen.findByText(WARN.title)).toBeInTheDocument();

    await click("Log out anyway");
    await expectSignedOut();
    expect(calls("get_drive_mnemonic")).toHaveLength(0);
  });

  it("closing the warning keeps the session", async () => {
    tauri.onInvoke("sign_out_check", () => WARN);

    await clickLogOut();
    expect(await screen.findByText(WARN.title)).toBeInTheDocument();

    await click("Close");
    await waitFor(() => expect(screen.queryByText(WARN.title)).toBeNull());
    expect(calls("logout_full")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Open account menu" })).toBeInTheDocument();
  });

  it("signs out at once, with no dialog, when Rust sees no risk", async () => {
    tauri.onInvoke("sign_out_check", () => ({
      backupRecommended: false,
      title: null,
      message: null,
    }));

    await clickLogOut();
    await expectSignedOut();
    expect(calls("sign_out_check")).toEqual([["sign_out_check", { accountId: ACCOUNT }]]);
    expect(screen.queryByText(WARN.title)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("still signs out when the check itself fails", async () => {
    tauri.onInvoke("sign_out_check", () => {
      throw { kind: "Other", message: "unknown command sign_out_check" };
    });

    await clickLogOut();
    await expectSignedOut();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
