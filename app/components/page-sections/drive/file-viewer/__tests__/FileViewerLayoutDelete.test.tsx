// The viewer's Delete for a file browsed from the server (no copy on this
// computer): offered while the server has Trash, as Move to Trash; with
// Trash off it has none, as the Drive's menus.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { deleteRulesAtom } from "@/app/lib/trash/deleteMode";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@/app/lib/capture/useCaptureAvailability", () => ({ useCaptureAvailability: () => "unavailable" }));
const openFileInEditor = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/app/lib/tauri/captureEditor", () => ({ openFileInEditor }));
const memberLabels = vi.hoisted(() => ({ set: new Set<string>() }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => memberLabels.set,
  useWritableMemberDriveLabels: () => new Set<string>(),
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Acct" }) }));
const selectFile = vi.hoisted(() => vi.fn());
const trashNow = vi.hoisted(() => vi.fn());
vi.mock("@/app/contexts/FileSelectionContext", () => ({
  useFileSelection: () => ({ replaceSelection: selectFile, trashNowRef: { current: trashNow }, askDeleteRef: { current: null } }),
}));
vi.mock("../FileViewerThumbnailStrip", () => ({ default: () => null }));
vi.mock("../FileViewerTitle", () => ({ default: () => null }));
// The viewer's Copy link is covered by FileViewerLayoutCopyLink.test.tsx.
vi.mock("../../useExistingLinks", () => ({
  useExistingLinks: () => ({ linkFor: () => null, isLoadingFor: () => false }),
}));
vi.mock("../../useCopyExistingLink", () => ({ useCopyExistingLink: () => vi.fn() }));

import FileViewerLayout from "../FileViewerLayout";
import { chooseFromMoreMenu, openMoreMenu } from "./moreMenu";

const remoteFile = {
  name: "report.pdf",
  actualFileName: "Work/report.pdf",
  label: "archive",
  fileId: "ab".repeat(32),
  arionCid: "cid-1",
  isAssigned: true,
} as unknown as FormattedUserFile;

function show(trash: boolean, onClose: () => void = () => {}, skipTrash = false) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { drive_trash: trash } as never);
  store.set(deleteRulesAtom, {
    address: "5Acct",
    skipTrash,
    drives: [{ label: "archive", canDeleteForever: true, skipsTrash: skipTrash }],
    at: Date.now(),
  });
  render(
    <Provider store={store}>
      <FileViewerLayout file={remoteFile} allFiles={[remoteFile]} onClose={onClose} onNavigate={() => {}} handleFileDownload={() => {}}>
        <div />
      </FileViewerLayout>
    </Provider>,
  );
}

beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  memberLabels.set = new Set();
  selectFile.mockClear();
  trashNow.mockClear();
  vi.mocked(invoke).mockClear();
});

describe("the viewer's Delete on a file browsed from the server", () => {
  it("moves it to Trash while the server has Trash", () => {
    show(true);
    const items = openMoreMenu();
    // The destructive one is last, under a line of its own.
    expect(items[items.length - 1]).toBe("Move to Trash");
    expect(screen.getAllByRole("separator")).toHaveLength(1);
  });

  it("is not offered with Trash off", () => {
    show(false);
    const items = openMoreMenu();
    expect(items).toContain("Rename");
    expect(items).not.toContain("Delete file");
    expect(items).not.toContain("Move to Trash");
  });
});

// The viewer closes, and the drive view behind does the moving: its toast
// and its Undo outlive the viewer. A permanent delete ticks the file there
// instead, where the selection bar asks first.
describe("the viewer's delete", () => {
  it("hands a Move to Trash to the drive view behind, at once", () => {
    const onClose = vi.fn();
    show(true, onClose);
    chooseFromMoreMenu("Move to Trash");
    expect(onClose).toHaveBeenCalled();
    expect(trashNow).toHaveBeenCalledWith(remoteFile);
    expect(selectFile).not.toHaveBeenCalled();
  });

  it("only ticks the file for a Delete forever", () => {
    const onClose = vi.fn();
    show(true, onClose, true);
    chooseFromMoreMenu("Delete forever");
    expect(onClose).toHaveBeenCalled();
    expect(selectFile).toHaveBeenCalledWith([remoteFile]);
    expect(trashNow).not.toHaveBeenCalled();
    expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).not.toContain("move_to_trash");
  });
});

describe("the viewer's keys while More is open", () => {
  it("closes the menu on Escape, not the viewer", () => {
    const onClose = vi.fn();
    show(true, onClose);
    openMoreMenu();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
