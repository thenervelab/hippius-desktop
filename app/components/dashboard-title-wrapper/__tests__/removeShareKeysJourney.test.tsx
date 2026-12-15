// "Log out and remove share keys" from the account menu, end to end in the
// webview: the real account menu, dialog and wallet context, with Rust
// replaced by `makeTauriMock`. Rust signs out inside the command, so the
// webview finishes its half of the sign-out without calling `logout_full`
// again, and a refused command leaves the session signed in.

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
vi.mock("next/dynamic", () => ({ default: () => () => null }));

vi.mock("@/app/lib/store/resetSyncSession", () => ({ resetSyncSession: vi.fn() }));
vi.mock("@/app/lib/hooks/useTraySync", () => ({ useTrayInit: vi.fn(), clearLoginStatusCache: vi.fn() }));
vi.mock("@/app/lib/hooks/useHcfsSync", () => ({ tryAutoInitSync: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/app/lib/hooks/useSyncEvents", () => ({ AUTH_RELOGIN_TOAST_ID: "auth-relogin" }));
vi.mock("@/app/lib/helpers/hippiusDesktopDB", () => ({ clearHippiusDesktopDB: vi.fn() }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { WalletAuthProvider, useWalletAuth } from "@/app/lib/wallet-auth-context";
import { appStore } from "@/app/lib/store/jotaiStore";
import ProfileCard from "../ProfileCard";

const ACCOUNT = "5AliceRemovesHerShareKeys";
const COMMAND = "remove_account_share_keys_and_sign_out";

function Session() {
  const { isAuthenticated, polkadotAddress } = useWalletAuth();
  return <div data-testid="session">{`${isAuthenticated}:${polkadotAddress ?? ""}`}</div>;
}

async function renderSignedIn() {
  tauri.onInvoke("restore_session", () => ({
    authenticated: true,
    substrateAddress: ACCOUNT,
    authType: "mnemonic",
    oauthSession: null,
    logoutTimeMs: null,
    shouldClearOauth: false,
    needsSyncMnemonic: false,
    redirectTo: null,
    syncRequiresReauth: false,
  }));
  tauri.onInvoke("stop_sync", () => null);
  tauri.onInvoke("current_release_channel", () => "main");
  render(
    <Provider store={appStore}>
      <WalletAuthProvider>
        <Session />
        <ProfileCard />
      </WalletAuthProvider>
    </Provider>,
  );
  await waitFor(() => expect(screen.getByTestId("session")).toHaveTextContent(`true:${ACCOUNT}`));
}

/** Account menu → "Log out and remove share keys…" → confirm. */
async function chooseRemoveAndConfirm() {
  const trigger = screen.getByRole("button", { name: "Open account menu" });
  act(() => {
    fireEvent.keyDown(trigger, { key: "Enter" });
  });
  fireEvent.click(await screen.findByText("Log out and remove share keys…"));
  expect(await screen.findByText(/removes this account's saved share link keys/)).toBeInTheDocument();
  expect(tauri.core.invoke).not.toHaveBeenCalledWith(COMMAND, expect.anything());
  fireEvent.click(screen.getByRole("button", { name: /Log out and remove/ }));
}

const calls = (command: string) => tauri.core.invoke.mock.calls.filter(([c]) => c === command);

beforeEach(() => {
  tauri.reset();
  router.push.mockReset();
  toast.error.mockReset();
  toast.warning.mockReset();
  window.localStorage.clear();
});

describe("Log out and remove share keys, from the account menu", () => {
  it("removes this account's keys and finishes the sign-out without a second logout", async () => {
    tauri.onInvoke(COMMAND, () => ({ keysRemoved: true, olderKeysMayRemain: false }));
    await renderSignedIn();

    await chooseRemoveAndConfirm();

    await waitFor(() => expect(screen.getByTestId("session")).toHaveTextContent("false:"));
    expect(calls(COMMAND)).toEqual([[COMMAND, { accountId: ACCOUNT }]]);
    expect(calls("logout_full")).toHaveLength(0);
    expect(router.push).toHaveBeenCalledWith("/login");
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("signs out and warns when older keys could not be checked with the server", async () => {
    tauri.onInvoke(COMMAND, () => ({ keysRemoved: true, olderKeysMayRemain: true }));
    await renderSignedIn();

    await chooseRemoveAndConfirm();

    await waitFor(() => expect(screen.getByTestId("session")).toHaveTextContent("false:"));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringMatching(/may still be here/));
    expect(router.push).toHaveBeenCalledWith("/login");
  });

  it("signs out and says so when the keys could not be removed", async () => {
    tauri.onInvoke(COMMAND, () => ({ keysRemoved: false, olderKeysMayRemain: false }));
    await renderSignedIn();

    await chooseRemoveAndConfirm();

    await waitFor(() => expect(screen.getByTestId("session")).toHaveTextContent("false:"));
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/couldn't be removed/));
  });

  it("stays signed in and shows Rust's sentence when the sign-out failed", async () => {
    tauri.onInvoke(COMMAND, () => {
      throw { kind: "Auth", message: "Logout failed — your session is still active." };
    });
    await renderSignedIn();

    await chooseRemoveAndConfirm();

    expect(await screen.findByRole("alert")).toHaveTextContent("Logout failed — your session is still active.");
    expect(screen.getByTestId("session")).toHaveTextContent(`true:${ACCOUNT}`);
    expect(router.push).not.toHaveBeenCalled();
  });
});
