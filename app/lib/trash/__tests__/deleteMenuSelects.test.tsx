// A file's menu Delete, whatever its label, never deletes: it opens the
// checkboxes with that file ticked and shows the selection bar, so more files
// can be ticked and moved together. Only the bar's own button acts, once, for
// everything selected. Every menu (row, right-click, card, viewer) goes
// through `useDeleteMenuAction`, so this pins all of them.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import React from "react";
import { invoke } from "@tauri-apps/api/core";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { FileSelectionProvider, useFileSelection } from "@/app/contexts/FileSelectionContext";
import { deleteRulesAtom, useDeleteMenuAction } from "../deleteMode";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => new Set<string>(),
  useWritableMemberDriveLabels: () => new Set<string>(),
}));
vi.mock("@/app/components/page-sections/drive/useCaptureInsightsItem", () => ({ useCaptureLinkTokens: () => () => [] }));
vi.mock("@/app/components/page-sections/drive/move/DriveMoveProvider", () => ({ useDriveMove: () => null }));
vi.mock("@/app/lib/capture/shortcutLabel", () => ({ isMacPlatform: () => true }));

import SelectionActionBar, { SelectionBarRoom } from "@/app/components/page-sections/drive/SelectionActionBar";

const file = (name: string): FormattedUserFile =>
  ({ name, actualFileName: name, label: "docs", isAssigned: true, source: `/Users/me/docs/${name}` }) as FormattedUserFile;
const A = file("a.txt");
const B = file("b.txt");

/** A row with its menu's Delete item, and a checkbox, as the drive views draw them. */
function Row({ row }: { row: FormattedUserFile }) {
  const deleteMenu = useDeleteMenuAction();
  const { toggleFileSelection } = useFileSelection();
  return (
    <div>
      <button type="button" onClick={() => deleteMenu.run(row)}>{`${deleteMenu.labelFor(row)} ${row.name}`}</button>
      <button type="button" onClick={() => toggleFileSelection(row)}>{`Tick ${row.name}`}</button>
    </div>
  );
}

function renderView({ skipTrash = false } = {}) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { drive_trash: true } as never);
  store.set(deleteRulesAtom, {
    address: "5Me",
    skipTrash,
    drives: [{ label: "docs", canDeleteForever: true, skipsTrash: skipTrash }],
    at: Date.now(),
  });
  const onDelete = vi.fn();
  render(
    <Provider store={store}>
      <FileSelectionProvider>
        <Row row={A} />
        <Row row={B} />
        <SelectionActionBar onDelete={onDelete} />
        <SelectionBarRoom />
      </FileSelectionProvider>
    </Provider>,
  );
  return onDelete;
}

const trashCalls = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => String(cmd).includes("trash") && cmd !== "get_trash_delete_rules");

beforeEach(() => {
  vi.mocked(invoke).mockClear();
});

describe("Move to Trash from a file's menu", () => {
  it("selects the file and shows the selection bar, moving nothing", () => {
    const onDelete = renderView();
    expect(screen.queryByText(/selected/)).toBeNull();
    expect(document.querySelector("[data-selection-bar-room]")).toBeNull();
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    expect(screen.getByText("1 file selected")).toBeInTheDocument();
    // The page makes room under the file box for the floating bar.
    expect(document.querySelector("[data-selection-bar-room]")).not.toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
    expect(trashCalls()).toEqual([]);
  });

  it("moves everything ticked after it in one go, from the bar", () => {
    const onDelete = renderView();
    fireEvent.click(screen.getByText("Move to Trash a.txt"));
    fireEvent.click(screen.getByText("Tick b.txt"));
    expect(screen.getByText("2 files selected")).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith([A, B], undefined, "trash");
    expect(screen.queryByText(/selected/)).toBeNull();
    expect(document.querySelector("[data-selection-bar-room]")).toBeNull();
  });
});

describe("Delete forever from a file's menu (Skip Trash on)", () => {
  it("selects the file without asking yet, and asks once from the bar", () => {
    const onDelete = renderView({ skipTrash: true });
    fireEvent.click(screen.getByText("Delete forever a.txt"));
    expect(screen.getByText("1 file selected")).toBeInTheDocument();
    expect(screen.queryByText("Delete forever?")).toBeNull();
    fireEvent.click(screen.getByText("Tick b.txt"));
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(screen.getByText("Delete forever?")).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
  });
});
