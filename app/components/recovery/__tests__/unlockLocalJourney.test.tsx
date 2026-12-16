// Journey: a computer whose saved key the server has no copy of. Rust tells
// the webview (`oauth_recovery_check_needed`, flow `unlock_local`) and the
// user opens the key with the password they use on this computer.
//
// The real tree the pages layout mounts: `WalletAuthProvider` (session from
// `restore_session`), `RecoveryEventListener`, `AccountRecoveryDialog`, the
// real `app/lib/utils/recovery` wrappers, and the reauth banner the dialog's
// Cancel raises. Only the Tauri boundary is mocked, plus the provider's
// tray/sync-start hooks (`useTraySync`, `useHcfsSync`), which build the tray
// and start sync and have nothing to do with this flow. The narrower
// `AccountRecoveryDialog.unlockLocal.test.tsx` mocks the utils layer instead.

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
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { WalletAuthProvider } from "@/app/lib/wallet-auth-context";
import { appStore } from "@/app/lib/store/jotaiStore";
import { activeRecoveryCheckAtom } from "@/app/lib/global-atoms/recoveryAtoms";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import RecoveryEventListener from "../RecoveryEventListener";
import AccountRecoveryDialog from "../AccountRecoveryDialog";
import { SyncReauthRequiredAlert } from "@/components/ui/SyncReauthRequiredAlert";

const ACCOUNT = "5LocalUnlockJourneyAccount";
const PROMPT = "Enter the password you use to unlock Hippius on this computer.";

const UNLOCK_LOCAL = {
  hasServerBlob: false,
  hasLocalMnemonic: true,
  canDecryptLocal: false,
  updatedAt: null,
  recommendedFlow: "unlock_local",
} as const;

const WRONG = { kind: "WrongUnlockPassword", message: "Wrong password. Try again." };

function restoredSession(authType: "oauth" | "mnemonic", syncRequiresReauth = false) {
  tauri.onInvoke("restore_session", () => ({
    authenticated: true,
    substrateAddress: ACCOUNT,
    authType,
    oauthSession:
      authType === "oauth"
        ? { token: "t", substrateAddress: ACCOUNT, provider: "google", email: "a@b.c" }
        : null,
    logoutTimeMs: null,
    shouldClearOauth: false,
    needsSyncMnemonic: false,
    redirectTo: null,
    syncRequiresReauth,
  }));
}

function renderApp() {
  return render(
    <Provider store={appStore}>
      <WalletAuthProvider>
        <RecoveryEventListener />
        <AccountRecoveryDialog />
        <SyncReauthRequiredAlert />
      </WalletAuthProvider>
    </Provider>,
  );
}

function calls(command: string) {
  return tauri.core.invoke.mock.calls.filter(([c]) => c === command);
}

function field() {
  return screen.getByPlaceholderText("Enter your password") as HTMLInputElement;
}

async function typeAndUnlock(value: string) {
  fireEvent.change(field(), { target: { value } });
  const unlock = screen.getByRole("button", { name: /^unlock$/i });
  // The button waits for the session's account, which `restore_session` sets.
  await waitFor(() => expect(unlock).toBeEnabled());
  await act(async () => {
    fireEvent.click(unlock);
  });
}

/** The session restore has answered and the webview holds the account. */
async function signedIn() {
  await waitFor(() => expect(calls("restore_session")).toHaveLength(1));
  await waitFor(() => expect(calls("stop_sync")).toHaveLength(1));
}

beforeEach(() => {
  tauri.reset();
  vi.clearAllMocks();
  localStorage.clear();
  appStore.set(activeRecoveryCheckAtom, null);
  appStore.set(syncRequiresReauthAtom, false);
  tauri.onInvoke("stop_sync", () => null);
  tauri.onInvoke("has_pending_rotation", () => false);
  tauri.onInvoke("report_signed_in", () => null);
});

describe("unlocking this computer's saved key (unlock_local)", () => {
  it("event → dialog → wrong password keeps it open → right password unlocks", async () => {
    restoredSession("oauth");
    // The listener mounts in the pre-auth boot gap: its own probe finds no
    // session, so only Rust's event can open the dialog.
    let probes = 0;
    tauri.onInvoke("check_recovery_state", () => {
      probes += 1;
      if (probes === 1) throw { kind: "Auth", message: "No active account" };
      return UNLOCK_LOCAL;
    });
    let attempt = 0;
    tauri.onInvoke("unlock_with_local_password", () => {
      attempt += 1;
      if (attempt === 1) throw WRONG;
      return null;
    });

    renderApp();
    await signedIn();
    await waitFor(() =>
      expect(tauri.event.listen.mock.calls.some(([n]) => n === "oauth_recovery_check_needed")).toBe(
        true,
      ),
    );
    await waitFor(() => expect(probes).toBe(1));
    expect(screen.queryByText(PROMPT)).toBeNull();

    await act(async () => {
      await tauri.emitEvent("oauth_recovery_check_needed", UNLOCK_LOCAL);
    });

    expect(await screen.findByText(PROMPT)).toBeInTheDocument();
    expect(screen.getByText("Unlock Your Account")).toBeInTheDocument();

    // Wrong password: Rust's sentence, the dialog stays, the typing stays.
    await typeAndUnlock("not it");
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong password. Try again.");
    expect(screen.getByText(PROMPT)).toBeInTheDocument();
    expect(field().value).toBe("not it");
    expect(calls("unlock_with_local_password")).toEqual([
      ["unlock_with_local_password", { accountId: ACCOUNT, password: "not it" }],
    ]);

    // Right password: unlocked, the dialog goes.
    await typeAndUnlock("the drive password");
    await waitFor(() => expect(screen.queryByText(PROMPT)).toBeNull());
    expect(calls("unlock_with_local_password")).toEqual([
      ["unlock_with_local_password", { accountId: ACCOUNT, password: "not it" }],
      ["unlock_with_local_password", { accountId: ACCOUNT, password: "the drive password" }],
    ]);
    expect(toast.success).toHaveBeenCalledWith("Account unlocked.");
    expect(screen.queryByRole("alert")).toBeNull();

    // This flow never asks the server: no blob is fetched or uploaded.
    expect(calls("recover_mnemonic")).toHaveLength(0);
    expect(calls("seal_and_upload_mnemonic")).toHaveLength(0);
  });

  it("Cancel raises the banner, and its button asks Rust again and reopens the dialog", async () => {
    restoredSession("oauth");
    tauri.onInvoke("check_recovery_state", () => {
      throw { kind: "Auth", message: "No active account" };
    });

    renderApp();
    await signedIn();
    await waitFor(() => expect(calls("check_recovery_state")).toHaveLength(1));
    await act(async () => {
      await tauri.emitEvent("oauth_recovery_check_needed", UNLOCK_LOCAL);
    });
    expect(await screen.findByText(PROMPT)).toBeInTheDocument();

    // From here on Rust answers the question the banner asks.
    tauri.onInvoke("check_recovery_state", () => UNLOCK_LOCAL);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    });
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(await screen.findByText("Sync needs your unlock password")).toBeInTheDocument();
    // The banner re-checks on mount; `unlock_local` keeps it up.
    await waitFor(() => expect(calls("check_recovery_state")).toHaveLength(2));
    expect(screen.getByText("Sync needs your unlock password")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enter unlock password" }));
    });
    expect(await screen.findByText(PROMPT)).toBeInTheDocument();
    expect(calls("check_recovery_state")).toHaveLength(3);
    expect(calls("unlock_with_local_password")).toHaveLength(0);
  });

  // The mount-time self-heal adopts `unlock_local` for an OAuth session only:
  // a seed-phrase user gets back in with the phrase, not a password they may
  // never have chosen. The probe answers only once the session (and its
  // account type) is on screen, so the decision sees the real auth type.
  async function selfHeal(authType: "oauth" | "mnemonic") {
    restoredSession(authType, true);
    let answer!: (v: unknown) => void;
    const pending = new Promise((r) => (answer = r));
    let first = true;
    tauri.onInvoke("check_recovery_state", () => {
      if (first) {
        first = false;
        return pending;
      }
      return UNLOCK_LOCAL;
    });

    renderApp();
    await signedIn();
    const banner =
      authType === "oauth" ? "Sync needs your unlock password" : "Sync needs your access key";
    expect(await screen.findByText(banner)).toBeInTheDocument();

    await act(async () => {
      answer(UNLOCK_LOCAL);
      await pending;
    });
  }

  it("an OAuth session's mount-time probe opens the dialog", async () => {
    await selfHeal("oauth");
    expect(await screen.findByText(PROMPT)).toBeInTheDocument();
  });

  it("a seed-phrase session's mount-time probe does not", async () => {
    await selfHeal("mnemonic");
    // Let anything the probe scheduled land before looking.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(screen.queryByText("Unlock Your Account")).toBeNull();
    // The banner, which sends them to their seed phrase, stays the way in.
    expect(screen.getByRole("button", { name: "Enter access key" })).toBeInTheDocument();
    expect(calls("unlock_with_local_password")).toHaveLength(0);
  });
});
