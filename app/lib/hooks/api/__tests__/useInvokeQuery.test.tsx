import { describe, it, expect, beforeEach, vi } from "vitest";
import React from "react";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useInvokeQuery } from "@/app/lib/hooks/api/useInvokeQuery";

// Shared mock + a mutable auth-state holder, both hoisted so the vi.mock
// factories (which run before imports) can close over them.
const h = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return {
    tauri: makeTauriMock(),
    state: {
      polkadotAddress: null as string | null,
    },
  };
});
// vi.mock is hoisted above any destructuring, so the factories must reference
// the hoisted `h` directly (a destructured `tauri`/`state` would be in the TDZ
// when a factory first runs at import time).
vi.mock("@tauri-apps/api/core", () => h.tauri.core);
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: h.state.polkadotAddress }),
}));

const { tauri, state } = h;

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "TestQueryWrapper";
  return Wrapper;
}

beforeEach(() => {
  tauri.reset();
  state.polkadotAddress = null;
});

describe("useInvokeQuery", () => {
  it("stays disabled and never invokes when there is no address", async () => {
    const { result } = renderHook(
      () => useInvokeQuery({ command: "get_x", queryKey: ["x"] }),
      { wrapper: makeWrapper() }
    );
    // A disabled query sits idle.
    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(tauri.core.invoke).not.toHaveBeenCalled();
  });

  it("invokes with the auth address and default params", async () => {
    state.polkadotAddress = "5auth";
    tauri.onInvoke("get_x", () => ({ value: 1 }));
    const { result } = renderHook(
      () => useInvokeQuery({ command: "get_x", queryKey: ["x"] }),
      { wrapper: makeWrapper() }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ value: 1 });
    expect(tauri.core.invoke).toHaveBeenCalledWith("get_x", { accountId: "5auth" });
  });

  it("refetches under the new address when the signed-in account changes", async () => {
    state.polkadotAddress = "5accountA";
    tauri.onInvoke("get_x", (args) => ({ who: (args as { accountId: string }).accountId }));
    const { result, rerender } = renderHook(
      () =>
        useInvokeQuery({
          command: "get_x",
          queryKey: (addr) => ["x", addr], // address in the key: cache scoped per account
        }),
      { wrapper: makeWrapper() }
    );

    await waitFor(() => expect(result.current.data).toEqual({ who: "5accountA" }));

    state.polkadotAddress = "5accountB";
    rerender();

    await waitFor(() => expect(result.current.data).toEqual({ who: "5accountB" }));
    expect(tauri.core.invoke).toHaveBeenCalledWith("get_x", { accountId: "5accountB" });
  });

  it("stays disabled when the params builder returns null", async () => {
    state.polkadotAddress = "5auth";
    const { result } = renderHook(
      () => useInvokeQuery({ command: "get_x", queryKey: ["x"], params: () => null }),
      { wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(tauri.core.invoke).not.toHaveBeenCalled();
  });

  it("passes a custom params object through to invoke", async () => {
    state.polkadotAddress = "5auth";
    tauri.onInvoke("get_x", () => ({}));
    const { result } = renderHook(
      () =>
        useInvokeQuery({
          command: "get_x",
          queryKey: ["x"],
          params: (addr) => ({ owner: addr, page: 1 }),
        }),
      { wrapper: makeWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(tauri.core.invoke).toHaveBeenCalledWith("get_x", { owner: "5auth", page: 1 });
  });
});
