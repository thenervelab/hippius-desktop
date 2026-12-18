// What a file menu's Delete does. Move to Trash goes at once, as one row with
// its own Undo. A permanent delete never runs from a menu: it asks first, in
// the selection bar's dialog. Every menu (row, right-click, card, viewer) goes
// through `useDeleteMenuAction`, so this pins all of them.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import React from "react";
import { invoke } from "@tauri-apps/api/core";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { FileSelectionProvider, useFileSelection } from "@/app/contexts/FileSelectionContext";
import { deleteRulesAtom, trashesAtOnce, useDeleteMenuAction } from "../deleteMode";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => new Set<string>(),
  useWritableMemberDriveLabels: () => new Set<string>(),
}));
vi.mock("@/app/components/page-sections/drive/useCaptureInsightsItem", () => ({ useCaptureLinkTokens: () => () => [] }));
vi.mock("@/app/components/page-sections/drive/move/DriveMoveProvider", () => ({ useDriveMove: () => null }));
const remove = vi.hoisted(() => ({ calls: [] as Array<{ files: string[]; options: unknown }>, settle: [] as Array<() => void> }));
vi.mock("@/app/lib/hooks/use-delete-file", () => ({
  default: ({ files }: { files: Array<{ name: string }> }) => ({
    mutate: (options: unknown, callbacks?: { onSettled?: () => void }) => {
      remove.calls.push({ files: files.map((f) => f.name), options });
      remove.settle.push(() => callbacks?.onSettled?.());
    },
  }),
}));
vi.mock("@/app/lib/capture/shortcutLabel", () => ({ isMacPlatform: () => true }));

import TrashNowHost from "@/app/components/page-sections/drive/TrashNowHost";
import FilesPanel from "@/app/components/page-sections/drive/FilesPanel";
import SelectionActionBar from "@/app/components/page-sections/drive/SelectionActionBar";
import { SelectionToolbarProvider } from "@/app/components/page-sections/drive/SelectionToolbarSlot";

const file = (name: string): FormattedUserFile =>
  ({ name, actualFileName: name, label: "docs", isAssigned: true, source: `/Users/me/docs/${name}` }) as FormattedUserFile;
const A = file("a.txt");
const B = file("b.txt");

/** A row with its menu's Delete item, and the two ways to pick it. */
function Row({ row }: { row: FormattedUserFile }) {
  const deleteMenu = useDeleteMenuAction();
  const { toggleFileSelection, replaceSelection } = useFileSelection();
  return (
    <div>
      <button type="button" onClick={() => deleteMenu.run(row)}>{`${deleteMenu.labelFor(row)} ${row.name}`}</button>
      <button type="button" onClick={() => toggleFileSelection(row)}>{`Tick ${row.name}`}</button>
      <button type="button" onClick={() => replaceSelection([row])}>{`Select ${row.name}`}</button>
    </div>
  );
}

function renderView({ skipTrash = false, listed = true, trash = true } = {}) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { drive_trash: trash } as never);
  store.set(deleteRulesAtom, {
    address: "5Me",
    skipTrash,
    drives: listed ? [{ label: "docs", canDeleteForever: true, skipsTrash: skipTrash }] : [],
    at: Date.now(),
  });
  const onDelete = vi.fn();
  render(
    <Provider store={store}>
      <FileSelectionProvider>
        <SelectionToolbarProvider>
          <FilesPanel title="Files">
            <Row row={A} />
            <Row row={B} />
            <SelectionActionBar onDelete={onDelete} />
            <TrashNowHost />
          </FilesPanel>
        </SelectionToolbarProvider>
      </FileSelectionProvider>
    </Provider>,
  );
  return onDelete;
}

/** The deletes started so far. They start on a timer, so a test lets it run. */
const started = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return remove.calls;
};

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  remove.calls = [];
  remove.settle = [];
});

describe("Move to Trash from a file's menu", () => {
  it("moves the file at once, and picks nothing", async () => {
    renderView();
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    expect(await started()).toEqual([{ files: ["a.txt"], options: { mode: "trash" } }]);
    expect(screen.queryByText(/\d selected/)).toBeNull();
  });

  it("moves a second file while the first is still going, each on its own", async () => {
    renderView();
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    // A second click on the same row is the same move.
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    fireEvent.click(screen.getByText("Move to Trash b.txt"));
    expect((await started()).map((c) => c.files)).toEqual([["a.txt"], ["b.txt"]]);

    // Put back by Undo, it can go again.
    act(() => remove.settle[0]());
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    await waitFor(() => expect(remove.calls).toHaveLength(3));
  });

  it("takes the file out of the selection and leaves the rest ticked", async () => {
    renderView();
    fireEvent.click(screen.getByText("Select a.txt"));
    fireEvent.click(screen.getByText("Tick b.txt"));
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    expect((await started()).map((c) => c.files)).toEqual([["a.txt"]]);
    expect(screen.getByText("1 selected")).toBeInTheDocument();
  });

  // A folder shared on its own: its Trash is not this account's to open.
  it("only ticks the file in a drive Rust lists no rules for", async () => {
    renderView({ listed: false });
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    expect(await started()).toEqual([]);
  });
});

describe("several files picked", () => {
  it("are moved together by the toolbar, without waiting for a move still running", async () => {
    renderView();
    fireEvent.click(screen.getByText("Tick a.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    fireEvent.click(screen.getByText("Tick b.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    expect((await started()).map((c) => c.files)).toEqual([["a.txt"], ["b.txt"]]);
  });

  it("are one move", async () => {
    renderView();
    fireEvent.click(screen.getByText("Tick a.txt"));
    fireEvent.click(screen.getByText("Tick b.txt"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    expect(await started()).toEqual([{ files: ["a.txt", "b.txt"], options: { mode: "trash" } }]);
    expect(screen.queryByText(/\d selected/)).toBeNull();
  });
});

describe("trashesAtOnce", () => {
  const drives = [{ label: "docs", canDeleteForever: true, skipsTrash: false }];
  it("is for a Move to Trash in a listed drive alone", () => {
    expect(trashesAtOnce("trash", drives, "docs")).toBe(true);
    expect(trashesAtOnce("trash", drives, "other")).toBe(false);
    expect(trashesAtOnce("trash", null, "docs")).toBe(false);
    expect(trashesAtOnce("forever", drives, "docs")).toBe(false);
    expect(trashesAtOnce("legacy", drives, "docs")).toBe(false);
  });
});

describe("a permanent delete from a file's menu", () => {
  it("with Skip Trash on, asks at once about that file alone", async () => {
    const onDelete = renderView({ skipTrash: true });
    fireEvent.click(screen.getByText("Tick b.txt"));
    fireEvent.click(screen.getByText("Delete forever a.txt"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete forever?")).toBeInTheDocument();
    expect(within(dialog).getByRole("list", { name: "Files to delete" })).toHaveTextContent(/^a\.txt$/);
    expect(onDelete).not.toHaveBeenCalled();
    expect(await started()).toEqual([]);

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete forever" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete.mock.calls[0][0].map((f: FormattedUserFile) => f.name)).toEqual(["a.txt"]);
    expect(onDelete.mock.calls[0][2]).toBe("forever");
  });

  it("deletes nothing and picks nothing when the answer is Cancel", async () => {
    const onDelete = renderView({ skipTrash: true });
    fireEvent.click(screen.getByText("Delete forever a.txt"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(/\d selected/)).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("with Option held, asks, and letting go changes nothing", () => {
    const onDelete = renderView();
    act(() => {
      fireEvent.keyDown(window, { key: "Alt", altKey: true });
    });
    fireEvent.click(screen.getByText("Delete forever a.txt"));
    act(() => {
      fireEvent.keyUp(window, { key: "Alt", altKey: false });
    });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete forever" }));
    expect(onDelete.mock.calls[0][2]).toBe("forever");
  });

  it("with Trash off, asks with today's words", () => {
    const onDelete = renderView({ trash: false });
    fireEvent.click(screen.getByText("Delete a.txt"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete File" }));
    expect(onDelete.mock.calls[0][2]).toBe("legacy");
  });
});
