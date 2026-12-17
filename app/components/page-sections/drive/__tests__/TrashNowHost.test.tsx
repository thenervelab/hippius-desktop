// Move to Trash from a menu, with the real delete behind it: two rows sent one
// after the other are two moves with two toasts, and Undo on the first brings
// back the first only.

import { StrictMode, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryClientAtom } from "jotai-tanstack-query";
import { Provider, createStore } from "jotai";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/app/lib/utils/fileMutationEvents", () => ({ notifyFilesMutated: vi.fn(() => Promise.resolve()) }));
let toastId = 0;
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn((_title: string, opts?: { id?: number }) => opts?.id ?? ++toastId),
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));

import { toast } from "sonner";
import TrashNowHost from "../TrashNowHost";
import { FileSelectionProvider, useFileSelection } from "@/app/contexts/FileSelectionContext";
import { pendingRemovalsAtom } from "@/app/lib/drive/pendingRemovals";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const file = (name: string) =>
  ({ name, actualFileName: name, label: "docs", isAssigned: true, source: `/Users/me/docs/${name}` }) as FormattedUserFile;
const A = file("a.txt");
const B = file("b.txt");

function Menus() {
  const { trashNowRef } = useFileSelection();
  return (
    <>
      {[A, B].map((f) => (
        <button key={f.name} type="button" onClick={() => trashNowRef.current?.(f)}>
          {f.name}
        </button>
      ))}
      <button type="button" onClick={() => trashNowRef.current?.(A, B)}>
        both
      </button>
    </>
  );
}

function renderHost() {
  const store = createStore();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  store.set(queryClientAtom, client);
  const wrap = (children: ReactNode) => (
    <StrictMode>
      <QueryClientProvider client={client}>
        <Provider store={store}>
          <FileSelectionProvider>{children}</FileSelectionProvider>
        </Provider>
      </QueryClientProvider>
    </StrictMode>
  );
  render(
    wrap(
      <>
        <Menus />
        <TrashNowHost />
      </>,
    ),
  );
  return { hidden: () => store.get(pendingRemovalsAtom).map((r) => r.path) };
}

type TrashArgs = { files: Array<{ name: string }> };
const answers = new Map<string, (hold: string) => void>();
const calls = (cmd: string) => tauri.core.invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
type ToastOptions = { id: number; action?: { label: string; onClick: () => void } };
const movedToasts = () =>
  vi
    .mocked(toast.success)
    .mock.calls.map(([title, options]) => ({ title: String(title), ...(options as unknown as ToastOptions) }))
    .filter((t) => t.action);

beforeEach(() => {
  tauri.reset();
  vi.clearAllMocks();
  answers.clear();
  tauri.setInvokeFallback(() => null);
  tauri.onInvoke("move_to_trash", (args) => {
    const [{ name }] = (args as unknown as TrashArgs).files;
    return new Promise((resolve) =>
      answers.set(name, (hold) => resolve({ trashed: 1, failed: [], hold, undoable: true, retentionDays: 30 })),
    );
  });
  tauri.onInvoke("undo_move_to_trash", () => ({ restored: 1, leftInTrash: 0 }));
});

describe("Move to Trash on two rows, one after the other", () => {
  it("moves each on its own, and Undo on the first brings back only the first", async () => {
    const { hidden } = renderHost();
    fireEvent.click(screen.getByText("a.txt"));
    fireEvent.click(screen.getByText("b.txt"));
    await waitFor(() => expect(answers.size).toBe(2));
    expect(calls("move_to_trash")).toHaveLength(2);
    expect(hidden()).toEqual(["a.txt", "b.txt"]);

    // The second finishes first: neither may take the other's toast or Undo.
    await act(async () => answers.get("b.txt")!("hold-b"));
    await act(async () => answers.get("a.txt")!("hold-a"));
    await waitFor(() => expect(movedToasts()).toHaveLength(2));
    const [second, first] = movedToasts();
    expect(first.title).toContain("a.txt");
    expect(second.title).toContain("b.txt");
    expect(first.id).not.toBe(second.id);

    act(() => first.action!.onClick());
    await waitFor(() => expect(hidden()).toEqual(["b.txt"]));
    expect(calls("undo_move_to_trash")).toEqual([{ accountId: "5Me", hold: "hold-a" }]);
  });

  it("brings a row back when its move fails, and leaves the other one's alone", async () => {
    tauri.onInvoke("move_to_trash", (args) => {
      const [{ name }] = (args as unknown as TrashArgs).files;
      if (name === "a.txt") throw new Error("Hippius didn't answer.");
      return { trashed: 1, failed: [], hold: "hold-b", undoable: true, retentionDays: 30 };
    });
    const { hidden } = renderHost();
    fireEvent.click(screen.getByText("a.txt"));
    fireEvent.click(screen.getByText("b.txt"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hidden()).toEqual(["b.txt"]));
    expect(movedToasts()).toHaveLength(1);
  });
});

describe("Move to Trash on everything picked", () => {
  it("is one move with one toast, without what is already on its way", async () => {
    renderHost();
    fireEvent.click(screen.getByText("both"));
    await waitFor(() => expect(answers.size).toBe(1));
    expect(calls("move_to_trash")).toHaveLength(1);
    expect((calls("move_to_trash")[0] as unknown as TrashArgs).files.map((f) => f.name)).toEqual(["a.txt", "b.txt"]);

    fireEvent.click(screen.getByText("b.txt"));
    await act(async () => answers.get("a.txt")!("hold"));
    await waitFor(() => expect(movedToasts()).toHaveLength(1));
    expect(calls("move_to_trash")).toHaveLength(1);
  });
});
