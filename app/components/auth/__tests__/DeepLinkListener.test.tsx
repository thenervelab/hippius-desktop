// A sign-in link from the browser opens its callback page once, on any route,
// and never over a session that is already there.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const wallet = vi.hoisted(() => ({ isAuthenticated: false }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => wallet }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));
const links = vi.hoisted(() => ({
  initial: null as string[] | null,
  stop: vi.fn(),
  onOpenUrl: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-deep-link", () => ({
  getCurrent: async () => links.initial,
  onOpenUrl: links.onOpenUrl,
}));

import DeepLinkListener from "../DeepLinkListener";
import { persistOAuthSessionHint } from "@/app/lib/auth/oauthSessionHint";

const CALLBACK = "hippiusapp://auth/callback?code=abc&state=s";

/** Mounts the listener and hands back what the system calls on a new link. */
async function mounted() {
  const view = render(<DeepLinkListener />);
  await waitFor(() => expect(links.onOpenUrl).toHaveBeenCalled());
  const open = links.onOpenUrl.mock.calls[0][0] as (urls: string[]) => void;
  return { ...view, open: async (url: string) => act(async () => open([url])) };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  router.push.mockReset();
  router.replace.mockReset();
  wallet.isAuthenticated = false;
  links.initial = null;
  links.stop.mockReset();
  links.onOpenUrl.mockReset().mockResolvedValue(links.stop);
  invoke.mockReset().mockImplementation(async (_command: string, { url }: { url: string }) =>
    url.includes("auth/callback")
      ? { isCallback: true, callbackPath: "/auth/callback?code=abc&state=s", dedupKey: `hash:${url}` }
      : { isCallback: false, callbackPath: null, dedupKey: null },
  );
});

describe("DeepLinkListener", () => {
  it("opens the callback once, however often the system sends the link", async () => {
    const { open } = await mounted();
    await open(CALLBACK);
    await open(CALLBACK);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith("/auth/callback?code=abc&state=s");
    // The link carries the sign-in code, so only Rust's key for it is kept.
    expect(localStorage.getItem("last_processed_deep_link")).toBe(`hash:${CALLBACK}`);
  });

  it("leaves other links alone", async () => {
    const { open } = await mounted();
    await open("hippiusapp://open");
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("does not disturb somebody who is signed in", async () => {
    wallet.isAuthenticated = true;
    const { open } = await mounted();
    await open(CALLBACK);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("goes home while a saved session is still being restored", async () => {
    persistOAuthSessionHint({
      token: "t",
      userId: 1,
      username: "u",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const { open } = await mounted();
    await open(CALLBACK);
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("skips the launching link after the person went back to sign in, but not a new one", async () => {
    sessionStorage.setItem("manual_navigation", "true");
    links.initial = [CALLBACK];
    const { open } = await mounted();
    expect(router.push).not.toHaveBeenCalled();
    await open(CALLBACK);
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it("stops listening when it goes away before the listener is in place", async () => {
    let answer: (stop: () => void) => void = () => {};
    links.onOpenUrl.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = await mounted();
    unmount();
    await act(async () => answer(links.stop));
    expect(links.stop).toHaveBeenCalled();
  });
});
