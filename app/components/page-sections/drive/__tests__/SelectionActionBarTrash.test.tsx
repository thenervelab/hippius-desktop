import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import React from "react";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { deleteRulesAtom } from "@/app/lib/trash/deleteMode";

const h = vi.hoisted(() => ({
  selected: [] as FormattedUserFile[],
  clear: vi.fn(),
  members: new Set<string>(),
  writable: new Set<string>(),
}));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => h.members,
  useWritableMemberDriveLabels: () => h.writable,
}));
vi.mock("@/app/contexts/FileSelectionContext", () => ({
  useFileSelection: () => ({ selectedFiles: h.selected, clearSelection: h.clear, trashNowRef: { current: null }, askDeleteRef: { current: null } }),
}));
vi.mock("../useCaptureInsightsItem", () => ({ useCaptureLinkTokens: () => () => [] }));
vi.mock("../move/DriveMoveProvider", () => ({ useDriveMove: () => null }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Me" }),
}));
vi.mock("@/app/lib/capture/shortcutLabel", () => ({ isMacPlatform: () => true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));

import FilesPanel from "../FilesPanel";
import SelectionActionBar from "../SelectionActionBar";
import { SelectionToolbarProvider } from "../SelectionToolbarSlot";

const FILE = { name: "a.txt", actualFileName: "a.txt" } as FormattedUserFile;

function renderBar(trash: boolean, skip = false, canDeleteForever = true) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { drive_trash: trash } as never);
  store.set(deleteRulesAtom, {
    address: "5Me",
    skipTrash: skip,
    drives: [{ label: "default", canDeleteForever, skipsTrash: skip && canDeleteForever }],
    at: Date.now(),
  });
  const onDelete = vi.fn();
  render(
    <Provider store={store}>
      <SelectionToolbarProvider>
        <FilesPanel title="Files">
          <SelectionActionBar onDelete={onDelete} />
        </FilesPanel>
      </SelectionToolbarProvider>
    </Provider>,
  );
  return onDelete;
}

beforeEach(() => {
  h.selected = [FILE];
  h.clear.mockClear();
  h.members = new Set();
  h.writable = new Set();
});

describe("SelectionActionBar with Trash", () => {
  it("keeps today's Delete and its confirm when the server has no Trash", () => {
    const onDelete = renderBar(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getAllByText("Delete File").length).toBeGreaterThan(0);
  });

  it("moves to Trash at once, with no confirm", () => {
    const onDelete = renderBar(true);
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    expect(onDelete).toHaveBeenCalledWith([FILE], undefined, "trash");
    expect(screen.queryByText("Delete forever?")).toBeNull();
  });

  it("turns into Delete forever while Option is held, and asks first", () => {
    const onDelete = renderBar(true);
    act(() => {
      fireEvent.keyDown(window, { key: "Alt", altKey: true });
    });
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Delete forever?")).toBeInTheDocument();
  });

  it("always asks when Trash is skipped in Settings", () => {
    const onDelete = renderBar(true, true);
    fireEvent.click(screen.getByRole("button", { name: "Delete forever" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Delete forever?")).toBeInTheDocument();
  });

  it("moves to Trash on Cmd+Backspace and asks on Cmd+Option+Backspace", () => {
    const onDelete = renderBar(true);
    fireEvent.keyDown(window, { key: "Backspace", metaKey: true });
    expect(onDelete).toHaveBeenCalledWith([FILE], undefined, "trash");
    onDelete.mockClear();
    h.selected = [FILE];
    fireEvent.keyDown(window, { key: "Backspace", metaKey: true, altKey: true });
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("Delete forever?")).toBeInTheDocument();
  });

  it("in a drive the account may not delete forever, Option and the setting still move to Trash", () => {
    const onDelete = renderBar(true, true, false);
    act(() => {
      fireEvent.keyDown(window, { key: "Alt", altKey: true });
    });
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    expect(onDelete).toHaveBeenCalledWith([FILE], undefined, "trash");
    expect(screen.queryByText("Delete forever?")).toBeNull();
  });

  it("refuses the delete-forever shortcut where the account may not, asking nothing", () => {
    const onDelete = renderBar(true, false, false);
    fireEvent.keyDown(window, { key: "Backspace", metaKey: true, altKey: true });
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByText("Delete forever?")).toBeNull();
  });
});

// Rows browsed from the server (a drive not synced here, Recent files) are
// moved to Trash together from the bar, under the same rule as each row's
// own menu: where the account can only view, there is no delete at all.
describe("SelectionActionBar with rows browsed from the server", () => {
  const VIEW_ONLY = "shared:5Owner~0123456789abcdef";
  const remote = (name: string, label: string) =>
    ({ name, actualFileName: name, fileId: name.padEnd(64, "0"), label, isAssigned: true }) as FormattedUserFile;

  it("moves them all to Trash in one go", () => {
    h.selected = [remote("a.jpg", "Phone"), remote("b.jpg", "Phone")];
    const onDelete = renderBar(true);
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));
    expect(onDelete).toHaveBeenCalledWith(h.selected, undefined, "trash");
    expect(h.clear).toHaveBeenCalled();
  });

  it("offers no delete while one of them sits in a drive the account can only view", () => {
    h.selected = [remote("a.jpg", "Phone"), remote("b.jpg", VIEW_ONLY)];
    const onDelete = renderBar(true);
    expect(screen.queryByRole("button", { name: "Move to Trash" })).toBeNull();
    fireEvent.keyDown(window, { key: "Backspace", metaKey: true });
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("offers it again where the account may write that drive", () => {
    h.writable = new Set([VIEW_ONLY]);
    h.selected = [remote("a.jpg", "Phone"), remote("b.jpg", VIEW_ONLY)];
    renderBar(true);
    expect(screen.getByRole("button", { name: "Move to Trash" })).toBeInTheDocument();
  });

  it("keeps today's Delete, word for word, with Trash off", () => {
    h.selected = [remote("a.jpg", "Phone"), remote("b.jpg", VIEW_ONLY)];
    const onDelete = renderBar(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getAllByText("Delete Files").length).toBeGreaterThan(0);
  });
});
