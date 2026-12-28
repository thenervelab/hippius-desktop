import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isPendingRemoval, pendingRemovalsAtom } from "@/app/lib/drive/pendingRemovals";
import DriveMoveProvider, { useDriveMove, type MoveTarget } from "../DriveMoveProvider";

// What a move shows from the moment the person lets go: a "Moving" toast
// and the rows gone from the folder before Rust answers, then the result,
// with the rows back where they were when the move failed.
const mocks = vi.hoisted(() => ({
  answer: null as { resolve: (v: unknown) => void; reject: (e: unknown) => void } | null,
  toast: {
    loading: vi.fn(() => "toast-id"),
    success: vi.fn(),
    error: vi.fn(),
    message: vi.fn(),
    dismiss: vi.fn(),
  },
}));

vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(
    () =>
      new Promise((resolve, reject) => {
        mocks.answer = { resolve, reject };
      }),
  ),
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/app/contexts/FileSelectionContext", () => ({
  useFileSelection: () => ({ selectedFiles: [], clearSelection: vi.fn() }),
  selectionKey: (f: { actualFileName?: string; name: string }) => f.actualFileName ?? f.name,
}));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => new Set(),
  useWritableMemberDriveLabels: () => new Set(),
}));
vi.mock("@/app/lib/utils/userPreferencesDb", () => ({
  getUserPreference: vi.fn(() => Promise.resolve(true)),
  saveUserPreference: vi.fn(() => Promise.resolve()),
}));

const TARGET: MoveTarget = {
  label: "Main",
  remote: true,
  parentPath: "Docs",
  driveName: "My Drive",
  syncPath: null,
  readOnlyReason: null,
};
const ITEM = { path: "Docs/a.txt", isFolder: false, name: "a.txt" };

function setup() {
  const store = createStore();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let move: ReturnType<typeof useDriveMove> = null;
  function Grab() {
    move = useDriveMove();
    return null;
  }
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>
        <DriveMoveProvider target={TARGET}>
          <Grab />
        </DriveMoveProvider>
      </Provider>
    </QueryClientProvider>,
  );
  const hidden = () => isPendingRemoval(store.get(pendingRemovalsAtom), "Main", "Docs/a.txt", Date.now());
  return { move: () => move!, hidden, unmount };
}

const CLASH = {
  results: [
    { path: "Docs/a.txt", isFolder: false, status: "clash", newPath: null, message: null, clashIsFolder: false, replaced: false },
  ],
};

/** "settled", or "hung" when the move is still waiting after a while. */
const outcome = (done: Promise<void>) =>
  Promise.race([done.then(() => "settled"), new Promise((r) => setTimeout(() => r("hung"), 1000))]);

describe("move feedback", () => {
  beforeEach(() => {
    mocks.answer = null;
    Object.values(mocks.toast).forEach((fn) => fn.mockClear());
  });

  it("says Moving and takes the row away before Rust answers, then says where it went", async () => {
    const { move, hidden } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = move().moveTo([ITEM], "Archive", "Archive");
    });
    expect(mocks.toast.loading).toHaveBeenCalledWith('Moving "a.txt"…');
    expect(hidden()).toBe(true);

    await waitFor(() => expect(mocks.answer).not.toBeNull());
    await act(async () => {
      mocks.answer!.resolve({
        results: [
          { path: "Docs/a.txt", isFolder: false, status: "moved", newPath: "Archive/a.txt", message: null, clashIsFolder: false, replaced: false },
        ],
      });
      await done;
    });
    expect(mocks.toast.success).toHaveBeenCalledWith("Moved to Archive", expect.objectContaining({ id: "toast-id" }));
    expect(hidden()).toBe(true);
  });

  it("brings the row back and says why when the move fails", async () => {
    const { move, hidden } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = move().moveTo([ITEM], "Archive", "Archive");
    });
    await waitFor(() => expect(mocks.answer).not.toBeNull());
    await act(async () => {
      mocks.answer!.reject({ kind: "Validation", message: "This drive is too large to move files in" });
      await done;
    });
    expect(mocks.toast.error).toHaveBeenCalledWith(
      'Couldn\'t move "a.txt"',
      expect.objectContaining({ id: "toast-id", description: expect.stringContaining("too large") }),
    );
    expect(hidden()).toBe(false);
  });

  it("brings back an item the server refused while the rest moved", async () => {
    const { move, hidden } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = move().moveTo([ITEM], "Archive", "Archive");
    });
    await waitFor(() => expect(mocks.answer).not.toBeNull());
    await act(async () => {
      mocks.answer!.resolve({
        results: [
          { path: "Docs/a.txt", isFolder: false, status: "failed", newPath: null, message: "It's no longer there. Refresh and try again", clashIsFolder: false, replaced: false },
        ],
      });
      await done;
    });
    expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringContaining("couldn't be moved"), expect.objectContaining({ id: "toast-id" }));
    expect(hidden()).toBe(false);
  });

  // The name clash question is a dialog of this provider. Leaving the folder
  // (the drive list replaces it) must not leave the move waiting for an
  // answer nobody can give, behind a "Moving" toast that never goes.
  it("ends the move when the folder closes while its name question is open", async () => {
    const { move, hidden, unmount } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = move().moveTo([ITEM], "Archive", "Archive");
    });
    await waitFor(() => expect(mocks.answer).not.toBeNull());
    await act(async () => {
      mocks.answer!.resolve(CLASH);
    });
    unmount();
    expect(await outcome(done)).toBe("settled");
    expect(mocks.toast.dismiss).toHaveBeenCalledWith("toast-id");
    expect(hidden()).toBe(false);
  });

  it("does not ask once the folder has closed", async () => {
    const { move, unmount } = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => {
      done = move().moveTo([ITEM], "Archive", "Archive");
    });
    await waitFor(() => expect(mocks.answer).not.toBeNull());
    unmount();
    await act(async () => {
      mocks.answer!.resolve(CLASH);
    });
    expect(await outcome(done)).toBe("settled");
  });

  it("says so when another move is still running instead of doing nothing", async () => {
    const { move } = setup();
    act(() => {
      void move().moveTo([ITEM], "Archive", "Archive");
    });
    await act(async () => {
      await move().moveTo([{ ...ITEM, path: "Docs/b.txt", name: "b.txt" }], "Archive", "Archive");
    });
    expect(mocks.toast.message).toHaveBeenCalledWith("Another move is still running");
  });
});
