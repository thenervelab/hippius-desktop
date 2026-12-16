// Regression coverage for the reauth banner's auth-type branching
// (banner report 2026-08-19): an OAuth Google user was shown "Sync needs
// your seed phrase" with a CTA into the seed-phrase login form — a
// phrase OAuth users typically never saw. Their recovery affordance is
// the unlock (recovery) password dialog, chosen by Rust's
// `check_recovery_state`. The banner must:
//
//   - route mnemonic users straight to `/login?reauth=1` (unchanged);
//   - for OAuth users, re-run the recovery check and open
//     `AccountRecoveryDialog` (via `activeRecoveryCheckAtom`) for any
//     non-`proceed` flow;
//   - fall back to the seed-phrase form only when Rust answers `proceed`
//     AND the local mnemonic is unopenable -- the one state where the seed
//     phrase really is the last way back.
//
// `proceed` covers two opposite states and the banner used to treat both as
// the worst case: a healthy device (local authoritative, mnemonic openable)
// was sent to the sign-in screen, which reads as being logged out for no
// reason. Nothing clears the flag for an OAuth user either -- it is raised
// during session restore before the keychain rehydrates -- so the banner
// outlived its own condition. It now stands down on its own.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

import SyncReauthRequiredAlert from "../SyncReauthRequiredAlert";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  activeRecoveryCheckAtom,
  type RecoveryCheck,
} from "@/app/lib/global-atoms/recoveryAtoms";

const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

// authType is the only field the component reads from the auth context.
const authState = vi.hoisted(() => ({ authType: "mnemonic" as string | null }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ authType: authState.authType }),
}));

const checkRecoveryStateMock = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/utils/recovery", () => ({
  checkRecoveryState: checkRecoveryStateMock,
}));

const toastMock = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

function makeCheck(
  flow: RecoveryCheck["recommendedFlow"],
  canDecryptLocal = true
): RecoveryCheck {
  return {
    hasServerBlob: flow === "unlock",
    hasLocalMnemonic: true,
    canDecryptLocal,
    updatedAt: null,
    recommendedFlow: flow,
  };
}

function renderBanner(needsReauth = true) {
  const store = createStore();
  store.set(syncRequiresReauthAtom, needsReauth);
  render(
    <Provider store={store}>
      <SyncReauthRequiredAlert />
    </Provider>
  );
  return store;
}

beforeEach(() => {
  vi.clearAllMocks();
  authState.authType = "mnemonic";
});

describe("SyncReauthRequiredAlert", () => {
  it("renders nothing when reauth is not required", () => {
    renderBanner(false);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("mnemonic user: shows access-key copy and routes straight to the login form", () => {
    renderBanner();
    expect(screen.getByText("Sync needs your access key")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /enter access key/i }));

    expect(pushMock).toHaveBeenCalledWith("/login?reauth=1");
    // The seed-phrase path must never consult the recovery probe.
    expect(checkRecoveryStateMock).not.toHaveBeenCalled();
  });

  it("oauth user: shows unlock-password copy, never the mnemonic-login title", () => {
    authState.authType = "oauth";
    renderBanner();
    expect(screen.getByText("Sync needs your unlock password")).toBeInTheDocument();
    expect(screen.queryByText("Sync needs your access key")).not.toBeInTheDocument();
    expect(screen.getByText(/recovery seed if you forgot/i)).toBeInTheDocument();
  });

  // `proceed` means two opposite things and the banner used to treat both as
  // the worst case, sending a perfectly healthy device to the sign-in screen.
  // A user whose mnemonic was present and openable read that as being logged
  // out for no reason.
  it("oauth user on a healthy device: dismisses itself instead of going to login", async () => {
    authState.authType = "oauth";
    checkRecoveryStateMock.mockResolvedValue(makeCheck("proceed", true));
    const store = renderBanner();

    fireEvent.click(screen.getByRole("button", { name: /enter unlock password/i }));

    await waitFor(() => expect(store.get(syncRequiresReauthAtom)).toBe(false));
    expect(pushMock).not.toHaveBeenCalled();
    expect(store.get(activeRecoveryCheckAtom)).toBeNull();
  });

  // The banner is raised during session restore, before the keychain has
  // rehydrated the mnemonic, and nothing clears it for an OAuth user -- so it
  // outlived the condition. It now stands down on its own.
  it("oauth user on a healthy device: stands down on mount without being clicked", async () => {
    authState.authType = "oauth";
    checkRecoveryStateMock.mockResolvedValue(makeCheck("proceed", true));
    const store = renderBanner();

    await waitFor(() => expect(store.get(syncRequiresReauthAtom)).toBe(false));
    expect(pushMock).not.toHaveBeenCalled();
  });

  // The other `proceed`: local mnemonic unopenable and nothing on the server
  // to unlock. The seed phrase really is the only way back, so this one must
  // keep its existing route.
  it("oauth user whose local mnemonic is unopenable: still offers the seed-phrase form", async () => {
    authState.authType = "oauth";
    checkRecoveryStateMock.mockResolvedValue(makeCheck("proceed", false));
    const store = renderBanner();

    fireEvent.click(screen.getByRole("button", { name: /enter unlock password/i }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/login?reauth=1"));
    expect(store.get(syncRequiresReauthAtom)).toBe(true);
  });

  // An unreachable server is not evidence the device is fine.
  it("keeps the banner up when the recovery probe fails on mount", async () => {
    authState.authType = "oauth";
    checkRecoveryStateMock.mockRejectedValue(new Error("offline"));
    const store = renderBanner();

    await waitFor(() => expect(checkRecoveryStateMock).toHaveBeenCalled());
    expect(store.get(syncRequiresReauthAtom)).toBe(true);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("oauth user with a server blob: opens the recovery dialog instead of the login form", async () => {
    authState.authType = "oauth";
    const check = makeCheck("unlock");
    checkRecoveryStateMock.mockResolvedValue(check);
    const store = renderBanner();

    fireEvent.click(screen.getByRole("button", { name: /enter unlock password/i }));

    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toEqual(check));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("oauth user with only this computer's saved key (unlock_local): opens the password dialog, not the login form", async () => {
    authState.authType = "oauth";
    const check = makeCheck("unlock_local", false);
    checkRecoveryStateMock.mockResolvedValue(check);
    const store = renderBanner();

    fireEvent.click(screen.getByRole("button", { name: /enter unlock password/i }));

    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toEqual(check));
    expect(pushMock).not.toHaveBeenCalled();
    expect(store.get(syncRequiresReauthAtom)).toBe(true);
  });

  it("oauth user with a failed probe (unknown): opens the retry dialog, not the login form", async () => {
    authState.authType = "oauth";
    const check = makeCheck("unknown");
    checkRecoveryStateMock.mockResolvedValue(check);
    const store = renderBanner();

    fireEvent.click(screen.getByRole("button", { name: /enter unlock password/i }));

    await waitFor(() => expect(store.get(activeRecoveryCheckAtom)).toEqual(check));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("oauth user with a thrown recovery check: surfaces a toast and keeps the banner actionable", async () => {
    authState.authType = "oauth";
    checkRecoveryStateMock.mockRejectedValue(new Error("network down"));
    const store = renderBanner();

    const cta = screen.getByRole("button", { name: /enter unlock password/i });
    fireEvent.click(cta);

    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(pushMock).not.toHaveBeenCalled();
    expect(store.get(activeRecoveryCheckAtom)).toBeNull();
    // Button re-enables so the user can retry.
    await waitFor(() => expect(cta).toBeEnabled());
  });
});
