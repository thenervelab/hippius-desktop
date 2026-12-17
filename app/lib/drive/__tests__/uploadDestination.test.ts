import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const toast = vi.hoisted(() => ({ loading: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
const browse = vi.hoisted(() => ({ getLastBrowseDirectory: vi.fn(async () => "/Users/me/Desktop"), saveLastBrowseDirectory: vi.fn(async () => {}) }));
vi.mock("@/lib/utils/userPreferencesDb", () => browse);

import {
  addFilesToSyncedDrive,
  chooseLocalPaths,
  addFolderToSyncedDrive,
  listUploadDestinations,
  startingDrive,
} from "../uploadDestination";

const drive = (label: string, over: { remote?: boolean; shared?: boolean } = {}) => ({
  label,
  name: label,
  remote: over.remote ?? false,
  syncPath: over.remote ? null : `/Users/me/${label}`,
  shared: over.shared ?? false,
});

beforeEach(() => {
  invoke.mockReset();
  Object.values(toast).forEach((fn) => fn.mockReset());
});

describe("startingDrive", () => {
  it("opens on the account's own drive synced here, then its own online drive", () => {
    expect(startingDrive([drive("Team", { shared: true }), drive("Online", { remote: true }), drive("Here")])?.label).toBe("Here");
    expect(startingDrive([drive("Team", { shared: true }), drive("Online", { remote: true })])?.label).toBe("Online");
    expect(startingDrive([drive("Team", { shared: true })])?.label).toBe("Team");
    expect(startingDrive([])).toBeNull();
  });
});

describe("the upload commands", () => {
  it("lists every drive, leaving none out", async () => {
    invoke.mockResolvedValue([]);
    await listUploadDestinations("5Account");
    expect(invoke).toHaveBeenCalledWith("list_move_destinations", { accountId: "5Account", currentLabel: null });
  });

  it("copies files into the picked folder of a drive synced here", async () => {
    invoke.mockResolvedValue({ added: ["a.png"], failed: [] });
    const onUploaded = vi.fn();
    await addFilesToSyncedDrive({ syncPath: "/s", subfolder: "Photos/2026", paths: ["/a.png"], onStorageFull: vi.fn(), onUploaded });
    expect(invoke).toHaveBeenCalledWith("add_files", { syncPath: "/s", filePaths: ["/a.png"], subfolder: "Photos/2026", forFolder: false });
    expect(onUploaded).toHaveBeenCalled();
  });

  it("puts files at the drive's top level when no folder is picked", async () => {
    invoke.mockResolvedValue({ added: ["a.png"], failed: [] });
    await addFilesToSyncedDrive({ syncPath: "/s", subfolder: "", paths: ["/a.png"], onStorageFull: vi.fn() });
    expect(invoke).toHaveBeenCalledWith("add_files", expect.objectContaining({ subfolder: null }));
  });

  it("opens the plan dialog when the plan has no room", async () => {
    invoke.mockRejectedValue({ kind: "NotReady", subkind: "STORAGE_LIMIT_REACHED", message: "full" });
    const onStorageFull = vi.fn();
    await addFolderToSyncedDrive({ syncPath: "/s", subfolder: "", folderPath: "/Trip", onStorageFull });
    expect(onStorageFull).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says which files could not be added", async () => {
    invoke.mockResolvedValue({ added: [], failed: [{ name: "b.pdf", error: "denied" }] });
    const onUploaded = vi.fn();
    await addFilesToSyncedDrive({ syncPath: "/s", subfolder: "", paths: ["/b.pdf"], onStorageFull: vi.fn(), onUploaded });
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("b.pdf: denied"), expect.anything());
    expect(onUploaded).not.toHaveBeenCalled();
  });
});

describe("chooseLocalPaths", () => {
  it("asks for several files, or one folder, where the last pick was", async () => {
    dialog.open.mockResolvedValueOnce(["/Users/me/Desktop/a.png", "/Users/me/Desktop/b.pdf"]);
    expect(await chooseLocalPaths("files")).toEqual(["/Users/me/Desktop/a.png", "/Users/me/Desktop/b.pdf"]);
    expect(dialog.open).toHaveBeenLastCalledWith({ multiple: true, directory: false, defaultPath: "/Users/me/Desktop" });
    expect(browse.saveLastBrowseDirectory).toHaveBeenLastCalledWith("/Users/me/Desktop/a.png", true);
    dialog.open.mockResolvedValueOnce("/Users/me/Trip");
    expect(await chooseLocalPaths("folder")).toEqual(["/Users/me/Trip"]);
    expect(dialog.open).toHaveBeenLastCalledWith({ multiple: false, directory: true, defaultPath: "/Users/me/Desktop" });
  });

  it("is null when the dialog is closed", async () => {
    dialog.open.mockResolvedValueOnce(null);
    expect(await chooseLocalPaths("files")).toBeNull();
  });
});
