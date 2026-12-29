// Picking rows swaps the files toolbar's own line for the selection's
// actions: same line, same height, nothing floating and nothing moved.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { createStore, Provider } from "jotai";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { serverCapabilitiesAtom, shareModalFileAtom } from "@/app/lib/global-atoms/sharesAtoms";

const h = vi.hoisted(() => ({ selected: [] as FormattedUserFile[], clear: vi.fn() }));
const none = vi.hoisted(() => new Set<string>());
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => none,
  useWritableMemberDriveLabels: () => none,
}));
vi.mock("@/app/contexts/FileSelectionContext", () => ({
  useFileSelection: () => ({ selectedFiles: h.selected, clearSelection: h.clear, askDeleteRef: { current: null } }),
}));
vi.mock("../useCaptureInsightsItem", () => ({ useCaptureLinkTokens: () => () => [] }));
vi.mock("../move/DriveMoveProvider", () => ({ useDriveMove: () => null }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));

import FilesPanel from "../FilesPanel";
import SelectionActionBar from "../SelectionActionBar";
import { selectionCountLabel, selectionSize, SelectionToolbarButton } from "../SelectionToolbar";
import { SelectionToolbarProvider } from "../SelectionToolbarSlot";

const file = (name: string, size?: number) =>
  ({
    name,
    actualFileName: name,
    label: "Drive",
    size,
    isAssigned: true,
    syncStatus: "synced",
    source: `/me/Drive/${name}`,
  }) as FormattedUserFile;

function page() {
  return (
    <SelectionToolbarProvider>
      <FilesPanel title="Files" controls={<button type="button">File type</button>}>
        <p>rows</p>
        <SelectionActionBar onDelete={vi.fn()} />
      </FilesPanel>
    </SelectionToolbarProvider>
  );
}

function renderPage() {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { shares: true } as never);
  const view = render(<Provider store={store}>{page()}</Provider>);
  return { store, rerender: () => view.rerender(<Provider store={store}>{page()}</Provider>) };
}

const slot = () => screen.getByTestId("selection-toolbar-slot");
const toolbarLine = () => slot().previousElementSibling as HTMLElement;

beforeEach(() => {
  h.selected = [file("a.pdf", 1_000_000), file("b.pdf", 500_000)];
  h.clear.mockReset();
});

describe("the docked selection", () => {
  it("takes the toolbar's line, which keeps its box and only hides", () => {
    renderPage();
    expect(slot()).not.toHaveClass("hidden");
    expect(slot()).toHaveClass("absolute", "inset-0");
    expect(toolbarLine()).toHaveClass("invisible", "min-h-[51px]");
    expect(slot()).toHaveTextContent("2 selected");
    expect(slot()).toHaveTextContent(/1\.5\s?MB/);
    // One set of actions, and no second, floating bar.
    expect(screen.getAllByRole("button", { name: "Clear selection" })).toHaveLength(1);
    expect(document.querySelector(".fixed")).toBeNull();
  });

  it("gives the line back when the selection ends", () => {
    const { rerender } = renderPage();
    h.selected = [];
    rerender();
    expect(slot()).toHaveClass("hidden");
    expect(slot()).toBeEmptyDOMElement();
    expect(toolbarLine()).not.toHaveClass("invisible");
  });

  it("clears from the line", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(h.clear).toHaveBeenCalled();
  });

  it("offers a link for one item, and leaves it out for two", () => {
    const { rerender, store } = renderPage();
    expect(screen.queryByRole("button", { name: "Share via link" })).toBeNull();
    h.selected = [file("a.pdf", 1)];
    rerender();
    fireEvent.click(screen.getByRole("button", { name: "Share via link" }));
    expect(store.get(shareModalFileAtom)).toMatchObject({ relativePath: "a.pdf" });
  });
});

describe("selectionSize", () => {
  it("adds the sizes up", () => {
    expect(selectionSize([{ size: 1_000_000 }, { size: 500_000 }])).toMatch(/^1\.5\s?MB$/);
  });

  it("says nothing when one of them is unknown, or they are all empty", () => {
    expect(selectionSize([{ size: 1 }, { size: undefined }])).toBeNull();
    expect(selectionSize([{ size: 0 }])).toBeNull();
    expect(selectionSize([])).toBeNull();
  });
});

describe("an action's tooltip", () => {
  it("names the action only while its words are hidden", () => {
    // jsdom lays nothing out: every width is 0, as for a hidden label.
    render(<SelectionToolbarButton icon={null} label="Delete" onClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Delete" }).parentElement).toHaveAttribute("title", "Delete");
  });

  it("has no tooltip while the words show", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
    try {
      render(<SelectionToolbarButton icon={null} label="Delete" onClick={() => {}} />);
      expect(screen.getByRole("button", { name: "Delete" }).parentElement).not.toHaveAttribute("title");
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps a disabled action's reason either way", () => {
    const spy = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
    try {
      render(<SelectionToolbarButton icon={null} label="Share" title="Pick one file" disabled onClick={() => {}} />);
      expect(screen.getByRole("button", { name: "Share" }).parentElement).toHaveAttribute("title", "Pick one file");
    } finally {
      spy.mockRestore();
    }
  });
});

describe("the selection count on a paged folder", () => {
  it("says what of the folder a whole page is", () => {
    expect(selectionCountLabel(20, { pageRows: 20, total: 3214 })).toBe("20 of 3,214 selected");
  });

  it("stays short for part of a page, a folder on one page, or no pages", () => {
    expect(selectionCountLabel(3, { pageRows: 20, total: 3214 })).toBe("3 selected");
    expect(selectionCountLabel(12, { pageRows: 12, total: 12 })).toBe("12 selected");
    expect(selectionCountLabel(20, null)).toBe("20 selected");
  });
});
