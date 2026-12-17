import { describe, it, expect } from "vitest";
import { canRenameFile, remoteDriveLabel } from "../renameGating";
import { REMOTE_SOURCE_PREFIX } from "@/app/lib/hooks/use-nested-folder-listing";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const row = (over: Partial<FormattedUserFile> = {}): FormattedUserFile =>
  ({ name: "a.jpg", isAssigned: true, ...over }) as FormattedUserFile;

describe("canRenameFile — cloud-only rows", () => {
  // A browsed remote drive renames on the SERVER, so having nothing on
  // disk is no longer a reason to refuse. The drive to rename in comes
  // from the row's own source.
  it("allows a row inside a browsed remote drive", () => {
    expect(
      canRenameFile(row({ source: `${REMOTE_SOURCE_PREFIX}Camera Uploads` })),
    ).toBe(true);
  });

  // The bug this fixes: a remote FILE row deliberately carries NO source
  // (that absence is what marks it cloud-only for download and preview
  // routing), so a gate reading the `remote://` sentinel enabled rename on
  // a remote folder while every file inside it stayed disabled.
  it("allows a FILE inside a browsed remote drive, which carries no source", () => {
    expect(
      canRenameFile(
        row({ fileId: "abc", source: undefined, remoteDriveLabel: "Camera Uploads" }),
      ),
    ).toBe(true);
  });

  // A search hit that names no drive has nothing to rename it in.
  it("still refuses a cloud-only search hit with no drive", () => {
    expect(canRenameFile(row({ fileId: "abc", source: undefined }))).toBe(false);
  });

  // Recent files and search list files of drives not synced here with the
  // drive's label and no place on disk (Rust's `map_search_hit_to_entry`
  // leaves `source` empty for exactly those). They rename on the server.
  it("allows a server-listed file of a drive that is not synced here", () => {
    const hit = row({ fileId: "abc", source: "", label: "Documents", actualFileName: "Notes/a.jpg", syncStatus: "synced" });
    expect(canRenameFile(hit)).toBe(true);
    expect(remoteDriveLabel(hit)).toBe("Documents");
  });

  // Two drives that could be meant: the row names neither.
  it("refuses a server-listed file whose drive is unclear", () => {
    expect(canRenameFile(row({ fileId: "abc", source: "", label: "unclear:Documents" }))).toBe(false);
  });

  // A drive synced here gives its files a path on disk; one not downloaded
  // yet is pending, and the sync engine is about to write it.
  it("refuses a file of a drive synced here that is not downloaded yet", () => {
    expect(
      canRenameFile(row({ fileId: "abc", source: "/Users/a/Drive/a.jpg", label: "Drive", syncStatus: "pending" })),
    ).toBe(false);
  });

  it("still refuses a pending download", () => {
    expect(
      canRenameFile(row({ fileId: "abc", syncStatus: "pending" })),
    ).toBe(false);
  });

  // An empty label after the prefix names no drive.
  it("refuses a remote source with no drive name", () => {
    expect(canRenameFile(row({ source: REMOTE_SOURCE_PREFIX }))).toBe(false);
  });

  it("still refuses a row that has not finished uploading", () => {
    expect(
      canRenameFile(row({ isAssigned: false, source: `${REMOTE_SOURCE_PREFIX}Drive` })),
    ).toBe(false);
  });

  it("leaves an ordinary local row renameable", () => {
    expect(canRenameFile(row({ source: "/Users/a/Drive/a.jpg" }))).toBe(true);
  });
});

describe("remoteDriveLabel", () => {
  // The gate and the rename itself must resolve the drive identically, or
  // a row offers Rename and then fails on the way to the server.
  it("names the drive for both row shapes", () => {
    expect(remoteDriveLabel(row({ remoteDriveLabel: "Camera Uploads" }))).toBe(
      "Camera Uploads",
    );
    expect(
      remoteDriveLabel(row({ source: `${REMOTE_SOURCE_PREFIX}Camera Uploads` })),
    ).toBe("Camera Uploads");
  });

  it("names no drive for a local row or a bare search hit", () => {
    expect(remoteDriveLabel(row({ source: "/Users/a/Drive/a.jpg" }))).toBeNull();
    expect(remoteDriveLabel(row({ fileId: "abc" }))).toBeNull();
  });

  // A local row keeps its own path for rename (`rename_entry`), even with a
  // server id and a label beside it.
  it("names no drive for a file of a drive synced here", () => {
    expect(remoteDriveLabel(row({ fileId: "abc", source: "/Users/a/Drive/a.jpg", label: "Drive" }))).toBeNull();
  });
});
