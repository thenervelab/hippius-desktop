import { describe, expect, it } from "vitest";

import { toFolderRows } from "@/components/page-sections/drive/folder-list/folderRows";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

import { overviewDriveRow, overviewFolderHref } from "../overviewDriveRows";

const [remoteRow, localRow] = toFolderRows(
  [
    {
      // Two folders of one name: the label, not the name, says which drive.
      id: "tags-2",
      folderName: "tags",
      localPath: "/Users/me/tags",
      isLocal: true,
      status: "syncing",
      fileCount: 3,
      totalBytes: 1200,
      lastModified: 1_000,
    },
  ],
  [
    {
      folderName: "Photos",
      deviceName: "MacBook",
      fileCount: 9,
      totalBytes: 5000,
      lastModified: 2_000,
      origin: { kind: "otherDevice" },
    },
  ],
).map(overviewDriveRow);

const params = (href: string | null) => new URL(href ?? "", "http://app").searchParams;

const nested = (over: Partial<FormattedUserFile>): FormattedUserFile => ({
  ...localRow,
  isDriveRoot: undefined,
  name: "2024",
  actualFileName: "2024",
  location: undefined,
  ...over,
});

describe("a drive's row on the Overview", () => {
  it("reads a drive synced here from its folder on disk", () => {
    expect(localRow).toMatchObject({
      name: "tags",
      label: "tags-2",
      isFolder: true,
      isDriveRoot: true,
      source: "/Users/me/tags",
      size: 1200,
      fileCount: 3,
    });
    expect(localRow.remoteDriveLabel).toBeUndefined();
    expect(localRow.location).toBeUndefined();
  });

  it("reads any other drive from the server and says where it is", () => {
    expect(remoteRow).toMatchObject({
      label: "Photos",
      source: "remote://Photos",
      remoteDriveLabel: "Photos",
      location: "On MacBook",
    });
  });
});

describe("opening a row on the Overview", () => {
  it("opens the drive on the Drive page, by its label", () => {
    const href = overviewFolderHref(localRow);
    expect(href).toMatch(/^\/files\?/);
    expect(params(href).get("openLabel")).toBe("tags-2");
    expect(params(href).has("openRemote")).toBe(false);
    expect(params(href).has("openSubfolder")).toBe(false);
  });

  it("opens a drive that is not synced here from the server", () => {
    const opened = params(overviewFolderHref(remoteRow));
    expect(opened.get("openLabel")).toBe("Photos");
    expect(opened.get("openRemote")).toBe("1");
  });

  it("opens a folder inside an expanded drive at its whole path", () => {
    const opened = params(
      overviewFolderHref(nested({ source: "/Users/me/tags/Trips/2024" }), "Trips"),
    );
    expect(opened.get("openLabel")).toBe("tags-2");
    expect(opened.get("openSubfolder")).toBe("Trips/2024");
  });

  it("opens a folder at a drive's top level", () => {
    const opened = params(overviewFolderHref(nested({ source: "/Users/me/tags/2024" }), ""));
    expect(opened.get("openSubfolder")).toBe("2024");
  });
});
