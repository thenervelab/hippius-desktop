import { beforeEach, describe, expect, it, vi } from "vitest";

const error = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error } }));
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => path }));

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { getTrayQuickActions, getTrayRowActions } from "@/app/lib/tray/trayRowActions";
import type { UploadFeedItem } from "@/app/lib/upload-feed/mergeUploadFeed";
import { downloadFile } from "@/app/lib/utils/downloadFile";
import { getNextViewableFile, isViewableFile } from "@/app/lib/utils/mediaNavigation";
import { canRenameFile } from "@/app/lib/utils/renameGating";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import {
  refuseUnclearDrive,
  storeUnclearDrives,
  storedUnclearDrives,
  unclearDriveLabels,
  unclearDriveName,
  withClearDrives,
} from "../unclearDrive";

const photo = (over: Partial<FormattedUserFile> = {}) =>
  ({
    name: "IMG_1.jpg",
    actualFileName: "IMG_1.jpg",
    label: "Photos",
    fileId: "ab",
    arionHash: "ab",
    isAssigned: true,
    syncStatus: "synced",
    ...over,
  }) as FormattedUserFile;
const here = photo({ source: "/Users/me/Photos/IMG_1.jpg" });
const online = photo({ source: "" });
const [unclear] = withClearDrives([online], new Set(["Photos"]));

beforeEach(() => {
  error.mockReset();
  invoke.mockReset();
  localStorage.clear();
});

describe("a name that two drives have", () => {
  it("is one a synced drive has for its label, or two online drives have", () => {
    const online = ["Work", "Photos", "Work", "Music"].map((folderName) => ({ folderName }));
    expect([...unclearDriveLabels(["Photos"], online)].sort()).toEqual(["Photos", "Work"]);
  });

  it("says nothing about a file that is in a drive synced here, or in one nobody else is named like", () => {
    const music = photo({ label: "Music" });
    expect(withClearDrives([here, music], new Set(["Photos"]))).toEqual([here, music]);
  });

  it("leaves the online file nothing that could reach the other drive", () => {
    expect(unclearDriveName(unclear)).toBe("Photos");
    expect(unclear).toMatchObject({ name: "IMG_1.jpg", fileId: undefined, arionHash: "" });
    expect(unclear.label).not.toBe("Photos");
    expect(isSelectableRow(unclear)).toBe(false);
    expect(canRenameFile(unclear)).toBe(false);
    expect(isViewableFile(unclear)).toBe(false);
  });

  it("says why, and downloads nothing", async () => {
    expect(refuseUnclearDrive(here)).toBe(false);
    expect(error).not.toHaveBeenCalled();
    await downloadFile(unclear, "5Me");
    expect(invoke).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("You have two drives called “Photos”", expect.anything());
  });

  it("offers one item in the tray, and no link", () => {
    const row = { ...unclear, feedStatus: "completed" } as UploadFeedItem;
    expect(getTrayRowActions(row, "Finder", true, true).map((a) => a.id)).toEqual(["preview"]);
    expect(getTrayQuickActions(row, true)).toEqual([]);
  });

  it("is left for the tray, and taken away again", () => {
    storeUnclearDrives(new Set(["Photos"]));
    expect([...storedUnclearDrives()]).toEqual(["Photos"]);
    storeUnclearDrives(new Set());
    expect(storedUnclearDrives().size).toBe(0);
  });
});

describe("the viewer's next file", () => {
  it("follows the one on screen when another drive has the same path", () => {
    const work = photo({ label: "Work", source: "/w/IMG_1.jpg" });
    const last = photo({ label: "Work", source: "/w/z.jpg", name: "z.jpg", actualFileName: "z.jpg" });
    expect(getNextViewableFile(work, [here, work, last])).toBe(last);
  });
});
