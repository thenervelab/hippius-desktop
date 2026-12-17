// "Folder added" is said only once Rust has taken the folder.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/lib/hooks/useCreditCheck", () => ({ useCreditCheck: () => ({ checkEligibility: async () => true }) }));
vi.mock("@/app/lib/global-atoms/unpinAtoms", async () => {
  const { atom } = await import("jotai");
  return { hasConfiguredDrivesAtom: atom(true) };
});

import FolderToFolderUploadDialog from "../FolderToFolderUploadDialog";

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
  fireEvent.click(screen.getByRole("button", { name: "Upload Folder" }));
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
