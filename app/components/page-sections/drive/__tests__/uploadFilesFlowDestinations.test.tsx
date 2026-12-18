import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

// The short Upload files dialog sends the files where Upload to says: a drive
// synced here through `add_files`, a drive online (the account's own, or one
// shared with it) through the remote buttons' own upload, which routes a
// shared drive by the owner its label names. Its toast names the drive.

const chosen = vi.hoisted(() => ({ label: "default", path: "/Users/me/Hippius", remote: false, name: "Hippius" }));
vi.mock("@/components/ui/SyncFolderSelect", async () => {
  const React = await import("react");
  // Picks the drive in `chosen` once, as the real select does on mount.
  function MockSelect({ onChange }: { onChange: (l: string, p: string, r: boolean, n?: string) => void }) {
    React.useEffect(() => onChange(chosen.label, chosen.path, chosen.remote, chosen.name), [onChange]);
    return null;
  }
  return { default: MockSelect };
});
vi.mock("../upload-files-flow/FileDropzone", () => ({
  default: ({ setFiles }: { setFiles: (paths: string[]) => void }) => (
    <button type="button" onClick={() => setFiles(["/Users/me/a.png", "/Users/me/b.pdf"])}>
      Pick
    </button>
  ),
}));
vi.mock("@tauri-apps/api/path", () => ({ basename: async (p: string) => p.split("/").pop() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
const toast = vi.hoisted(() => ({ loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("@/lib/hooks/useCreditCheck", () => ({ useCreditCheck: () => ({ checkEligibility: async () => true }) }));
vi.mock("@/lib/utils/syncPathUtils", () => ({ getPrivateSyncPath: async () => ({ path: "/Users/me/Hippius" }) }));
vi.mock("@/app/lib/drive/lastUploadDrive", () => ({ rememberUploadDrive: vi.fn() }));
const local = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/lib/hooks/useFilesUpload", async () => {
  const real = await vi.importActual<typeof import("@/lib/hooks/useFilesUpload")>("@/lib/hooks/useFilesUpload");
  return { default: () => ({ upload: local.upload }), uploadingMessage: real.uploadingMessage };
});
const remote = vi.hoisted(() => ({ files: vi.fn(async () => {}) }));
vi.mock("@/app/lib/hooks/useRemoteUploadActions", () => ({ uploadPathsToRemoteFolder: remote.files }));

import UploadFilesFlow from "../upload-files-flow";
import { uploadingMessage } from "@/lib/hooks/useFilesUpload";

async function uploadTwo() {
  render(
    <Provider store={createStore()}>
      <UploadFilesFlow reset={() => {}} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Pick" }));
  const button = await screen.findByRole("button", { name: "Upload 2 files" });
  fireEvent.click(button);
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(chosen, { label: "default", path: "/Users/me/Hippius", remote: false, name: "Hippius" });
});

describe("the short Upload files dialog", () => {
  it("copies into a drive synced here and names it in the toast", async () => {
    await uploadTwo();
    await waitFor(() => expect(local.upload).toHaveBeenCalled());
    expect(local.upload).toHaveBeenCalledWith(
      ["/Users/me/a.png", "/Users/me/b.pdf"],
      expect.objectContaining({ driveName: "Hippius" }),
      "/Users/me/Hippius",
    );
    expect(toast.loading).toHaveBeenCalledWith("Uploading 2 files to Hippius…", expect.anything());
    expect(remote.files).not.toHaveBeenCalled();
  });

  it("uploads into a drive shared with the account by its owner-naming label", async () => {
    Object.assign(chosen, { label: "shared:5Ann~feedface", path: "", remote: true, name: "Brand assets" });
    await uploadTwo();
    await waitFor(() => expect(remote.files).toHaveBeenCalled());
    expect(remote.files).toHaveBeenCalledWith(
      expect.objectContaining({
        account: "5Me",
        label: "shared:5Ann~feedface",
        paths: ["/Users/me/a.png", "/Users/me/b.pdf"],
      }),
    );
    expect(local.upload).not.toHaveBeenCalled();
  });
});

describe("uploadingMessage", () => {
  it("says what is uploaded and to which drive, never a sync folder", () => {
    expect(uploadingMessage("2 files", "Work")).toBe("Uploading 2 files to Work…");
    expect(uploadingMessage("Invoice.pdf", null)).toBe("Uploading Invoice.pdf…");
  });
});
