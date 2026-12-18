// "Folder added" is said only once Rust has taken the folder.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
// The main window's own drop event, as the drive root's folder dialog hears it.
type DragPayload = { type: "enter" } | { type: "leave" } | { type: "drop"; paths: string[] };
const drag = vi.hoisted(() => ({ handler: null as null | ((e: { payload: DragPayload }) => void) }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: (cb: (e: { payload: DragPayload }) => void) => {
      drag.handler = cb;
      return Promise.resolve(() => {
        drag.handler = null;
      });
    },
  }),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({ stat: async () => ({ isDirectory: true }) }));
vi.mock("@/lib/utils/userPreferencesDb", () => ({
  getLastBrowseDirectory: async () => undefined,
  saveLastBrowseDirectory: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/lib/hooks/useCreditCheck", () => ({ useCreditCheck: () => ({ checkEligibility: async () => true }) }));
vi.mock("@/app/lib/global-atoms/unpinAtoms", async () => {
  const { atom } = await import("jotai");
  return { hasConfiguredDrivesAtom: atom(true) };
});

import FolderToFolderUploadDialog from "../FolderToFolderUploadDialog";
import { osDropsClaimed } from "@/app/lib/drive/osDrop";

function addFolder() {
  render(
    <Provider store={createStore()}>
      <FolderToFolderUploadDialog
        open
        onClose={() => {}}
        parentFolderName="Work"
        mainFolderActualName="Work"
        syncBasePath="/Users/me/Hippius"
        initialFolderPath="/Users/me/Photos"
      />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Upload" }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("uploading a folder into a folder", () => {
  it("says it was added once it was", async () => {
    invoke.mockResolvedValue({ name: "Photos", skippedHidden: 0 });
    addFolder();
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith("add_folder", expect.objectContaining({ folderPath: "/Users/me/Photos" }));
  });

  it("says only why when it was refused", async () => {
    invoke.mockRejectedValue({ kind: "Validation", message: "Photos is already here." });
    addFolder();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Failed to upload folder: Photos is already here."),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("choosing the folder inside a folder", () => {
  function openEmpty() {
    render(
      <Provider store={createStore()}>
        <FolderToFolderUploadDialog
          open
          onClose={() => {}}
          parentFolderName="Projects"
          mainFolderActualName="Projects"
          syncBasePath="/Users/me/Hippius"
        />
      </Provider>,
    );
  }

  // The same words and the same drop as Upload folder at a drive's root.
  it("asks for a folder or a drop, and takes one dropped on the window", async () => {
    openEmpty();
    expect(screen.getByRole("button", { name: "Choose a folder, or drop one here" })).toBeInTheDocument();
    await waitFor(() => expect(drag.handler).not.toBeNull());
    expect(osDropsClaimed()).toBe(true);
    await act(async () => drag.handler?.({ payload: { type: "drop", paths: ["/Users/me/Holiday"] } }));
    expect(await screen.findByText("/Users/me/Holiday")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled();
  });
});
