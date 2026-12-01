import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

import useDeleteFile, { deletePlace, splitByFailures } from "../use-delete-file";
import { isPendingRemoval, pendingRemovalsAtom, SETTLED_HIDE_MS } from "@/app/lib/drive/pendingRemovals";
import { TRASH_QUERY_KEY } from "@/app/lib/trash/queryKeys";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

// Each `delete_files` call waits until the test answers it, so what the list
// shows WHILE the delete runs can be checked.
let answer: { resolve: (v: unknown) => void; reject: (e: unknown) => void } | null = null;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(
    () =>
      new Promise((resolve, reject) => {
        answer = { resolve, reject };
      }),
  ),
}));

vi.mock("@/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5TestAddress" }),
}));

vi.mock("sonner", () => ({
  toast: { loading: vi.fn(() => "toast-id"), success: vi.fn(), warning: vi.fn(), error: vi.fn(), dismiss: vi.fn() },
}));

function file(name: string, extra: Partial<FormattedUserFile> = {}): FormattedUserFile {
  return {
    name,
    actualFileName: `Docs/${name}`,
    size: 1,
    createdAt: 0,
    arionHash: "",
    arionCid: "",
    source: `/Users/me/Hippius/Docs/${name}`,
    minerIds: [],
    isAssigned: true,
    lastChargedAt: 0,
    isFolder: false,
    type: "private",
    isErasureCoded: false,
    mainReqHash: "",
    label: "hippius",
    ...extra,
  } as FormattedUserFile;
}

const A = file("a.txt");
const B = file("b.txt");

function render(files: FormattedUserFile[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const store = createStore();
  store.set(queryClientAtom, queryClient);
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>{children}</Provider>
    </QueryClientProvider>
  );
  const { result } = renderHook(() => useDeleteFile({ files }), { wrapper });
  const hidden = (f: FormattedUserFile) => isPendingRemoval(store.get(pendingRemovalsAtom), f.label, `Docs/${f.name}`, Date.now());
  return { result, store, queryClient, hidden };
}

describe("useDeleteFile: the rows leave the list at once", () => {
  beforeEach(() => {
    answer = null;
  });

  it("hides the rows while the delete runs and keeps them hidden once it succeeds", async () => {
    const { result, hidden, store } = render([A, B]);
    act(() => result.current.mutate());
    await waitFor(() => expect(answer).not.toBeNull());
    // Before Rust has answered, the rows are already gone.
    expect(hidden(A)).toBe(true);
    expect(hidden(B)).toBe(true);

    await act(async () => answer!.resolve({ deleted: 2, failed: [] }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(hidden(A)).toBe(true);
    // Only while the listing catches up, then the entry lapses.
    const until = Math.max(...store.get(pendingRemovalsAtom).map((e) => e.until));
    expect(until).toBeLessThanOrEqual(Date.now() + SETTLED_HIDE_MS);
  });

  it("brings the rows back when the delete fails", async () => {
    const { result, hidden } = render([A, B]);
    act(() => result.current.mutate());
    await waitFor(() => expect(answer).not.toBeNull());
    expect(hidden(A)).toBe(true);

    await act(async () => answer!.reject(new Error("ipc transport failure")));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(hidden(A)).toBe(false);
    expect(hidden(B)).toBe(false);
  });

  it("brings back only the row that failed when Rust names it", async () => {
    const { result, hidden } = render([A, B]);
    act(() => result.current.mutate());
    await waitFor(() => expect(answer).not.toBeNull());

    await act(async () => answer!.resolve({ deleted: 1, failed: [{ name: "Docs/b.txt", error: "in use" }] }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(hidden(A)).toBe(true);
    expect(hidden(B)).toBe(false);
  });

  it("marks Trash stale once the delete is done", async () => {
    const { result, queryClient } = render([A]);
    const spy = vi.spyOn(queryClient, "invalidateQueries");
    act(() => result.current.mutate());
    await waitFor(() => expect(answer).not.toBeNull());
    await act(async () => answer!.resolve({ deleted: 1, failed: [] }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(spy.mock.calls.some(([arg]) => (arg as { queryKey?: unknown[] })?.queryKey?.[0] === TRASH_QUERY_KEY)).toBe(true);
  });
});

describe("splitByFailures", () => {
  it("keeps every row gone when nothing failed", () => {
    expect(splitByFailures([A, B], [])).toEqual({ gone: [A, B], back: [] });
  });

  it("brings back the rows the failures name", () => {
    expect(splitByFailures([A, B], ["Docs/a.txt"])).toEqual({ gone: [B], back: [A] });
  });

  it("brings every row back when a failure names no row, so no present file stays hidden", () => {
    expect(splitByFailures([A, B], ["something else"])).toEqual({ gone: [], back: [A, B] });
  });

  it("names a folder by its path in the drive", () => {
    const folder = file("Trip", { isFolder: true, actualFileName: "Trip", parentRelativePath: "Docs" });
    expect(deletePlace(folder)).toEqual({ label: "hippius", path: "Docs/Trip" });
  });
});
