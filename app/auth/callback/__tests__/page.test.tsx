import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.0.0-test" }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const nav = vi.hoisted(() => ({ replace: vi.fn(), search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const auth = vi.hoisted(() => ({ setOAuthSession: vi.fn(async () => {}) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => auth }));
vi.mock("@/app/lib/utils/recovery", () => ({
  checkRecoveryState: vi.fn(async () => ({ recommendedFlow: "proceed" })),
}));

import OAuthCallbackPage from "../page";
import { OAUTH_SESSION_KEY } from "@/app/lib/auth/oauthSessionHint";

const ADDRESS = "5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8";
const SESSION = {
  token: "bearer",
  userId: 42,
  username: "alice",
  email: "alice@example.com",
  substrateAddress: ADDRESS,
  provider: "google",
  expiresAt: "2099-01-01T00:00:00Z",
};

function renderPage(search: string) {
  nav.search = search;
  // The page fixes the double-`?` URL quirk from `window.location`; keep it
  // in step with the search params under test.
  window.history.replaceState(null, "", `/auth/callback?${search}`);
  render(
    <Provider store={createStore()}>
      <OAuthCallbackPage />
    </Provider>,
  );
}

function invokedWith(command: string) {
  return tauri.core.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
}

beforeEach(() => {
  tauri.reset();
  nav.replace.mockClear();
  auth.setOAuthSession.mockClear();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("a callback Rust could not tie to this computer's sign-in", () => {
  beforeEach(() => {
    tauri.onInvoke("complete_oauth_flow", () => ({
      status: "confirmAccount",
      account: { label: "alice@example.com", substrateAddress: ADDRESS, provider: "google" },
    }));
  });

  it("asks before signing in, and saves nothing while it asks", async () => {
    renderPage("source=desktop&code=abc");

    expect(await screen.findByText("Sign in as alice@example.com?")).toBeInTheDocument();
    expect(screen.getByTestId("oauth-confirm-address")).toHaveTextContent(ADDRESS);
    expect(auth.setOAuthSession).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(OAUTH_SESSION_KEY)).toBeNull();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(invokedWith("resolve_oauth_sign_in")).toEqual([]);
  });

  it("Continue confirms the account shown and signs in", async () => {
    tauri.onInvoke("resolve_oauth_sign_in", () => SESSION);
    renderPage("source=desktop&code=abc");

    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/"));
    expect(invokedWith("resolve_oauth_sign_in")).toEqual([{ confirm: true, substrateAddress: ADDRESS }]);
    expect(auth.setOAuthSession).toHaveBeenCalledWith(expect.objectContaining({ substrateAddress: ADDRESS }));
  });

  it("Cancel discards the sign-in and goes back to login", async () => {
    tauri.onInvoke("resolve_oauth_sign_in", () => null);
    renderPage("source=desktop&code=abc");

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login"));
    expect(invokedWith("resolve_oauth_sign_in")).toEqual([{ confirm: false, substrateAddress: ADDRESS }]);
    expect(auth.setOAuthSession).not.toHaveBeenCalled();
  });

  it("shows Rust's refusal when the confirmation is refused", async () => {
    tauri.onInvoke("resolve_oauth_sign_in", () => {
      throw { kind: "Auth", message: "This sign-in waited too long to be confirmed." };
    });
    renderPage("source=desktop&code=abc");

    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));

    expect(await screen.findByText("This sign-in waited too long to be confirmed.")).toBeInTheDocument();
    expect(auth.setOAuthSession).not.toHaveBeenCalled();
  });
});

describe("the callback page", () => {
  it("signs in at once when Rust tied the callback to this computer's sign-in", async () => {
    tauri.onInvoke("complete_oauth_flow", () => ({ status: "signedIn", session: SESSION }));
    renderPage("source=desktop&code=abc&state=s1");

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/"));
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(auth.setOAuthSession).toHaveBeenCalledTimes(1);
  });

  it("sends Rust only what a code exchange uses", async () => {
    tauri.onInvoke("complete_oauth_flow", () => ({ status: "signedIn", session: SESSION }));
    renderPage("source=desktop&code=abc&state=s1&token=forged&username=mallory&substrate_address=5Mallory");

    await waitFor(() => expect(invokedWith("complete_oauth_flow")).toHaveLength(1));
    expect(invokedWith("complete_oauth_flow")[0]).toEqual({
      params: { code: "abc", state: "s1", error: null, errorDescription: null },
    });
  });

  it("never forwards a direct-grant link with no code", async () => {
    await act(async () => renderPage("source=desktop&token=forged&substrate_address=5Mallory"));

    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/login"));
    expect(invokedWith("complete_oauth_flow")).toEqual([]);
  });
});
