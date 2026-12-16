// A whole drive's row (Starred) can never be selected: its source is the
// drive's sync root, so a bulk Delete or Move from the selection bar would act
// on the whole drive folder. Every way into the selection refuses it.
import React from "react";
import { describe, expect, it } from "vitest";
import { act, render, renderHook } from "@testing-library/react";

import { FileSelectionProvider, useFileSelection } from "../FileSelectionContext";
import type { FormattedUserFile } from "../../lib/hooks/use-user-files";
import { isSelectableRow } from "../../lib/utils/selectableRow";

const row = (over: Partial<FormattedUserFile>): FormattedUserFile =>
  ({
    name: "x",
    actualFileName: "x",
    isAssigned: true,
    label: "Docs",
    arionHash: "",
    arionCid: "",
    minerIds: [],
    createdAt: 0,
    lastChargedAt: 0,
    isErasureCoded: false,
    mainReqHash: "",
    ...over,
  }) as FormattedUserFile;

const drive = row({ name: "Docs", actualFileName: "", isFolder: true, isDriveRoot: true, source: "/d" });
const folder = row({ name: "Work", actualFileName: "Work", isFolder: true, source: "/d/Work" });

describe("selecting a whole drive's row", () => {
  it("is refused by every way into the selection", () => {
    const { result } = renderHook(() => useFileSelection(), {
      wrapper: ({ children }) => <FileSelectionProvider>{children}</FileSelectionProvider>,
    });
    act(() => result.current.toggleFolderSelection(drive));
    act(() => result.current.toggleFileSelection(drive));
    act(() => result.current.replaceSelection([drive]));
    expect(result.current.selectedFiles).toEqual([]);
    act(() => result.current.replaceSelection([drive, folder]));
    expect(result.current.selectedFiles.map((f) => f.name)).toEqual(["Work"]);
    act(() => result.current.addFilesToSelection([drive]));
    expect(result.current.selectedFiles.map((f) => f.name)).toEqual(["Work"]);
  });

  it("leaves every other synced row selectable", () => {
    expect(isSelectableRow(folder)).toBe(true);
    expect(isSelectableRow(drive)).toBe(false);
    expect(isSelectableRow({ ...folder, isAssigned: false })).toBe(false);
  });
});

// Rows with no copy on this computer (a drive browsed from the server, Recent
// files, a search hit) are moved to Trash one at a time from their menus, so
// they are selected like any other row to move many at once. A row still
// uploading is not.
describe("selecting rows browsed from the server", () => {
  const remoteFile = row({ name: "a.jpg", actualFileName: "Photos/a.jpg", fileId: "ab".repeat(32), label: "Phone", remoteDriveLabel: "Phone" });
  const remoteFolder = row({ name: "Trip", actualFileName: "Trip", isFolder: true, source: "remote://Phone", label: "Phone", parentRelativePath: "Photos" });
  const recent = row({ name: "b.mp4", actualFileName: "b.mp4", source: "", fileId: "cd".repeat(32), label: "Phone", syncStatus: "synced" });
  const uploading = row({ name: "c.mov", actualFileName: "c.mov", isAssigned: false, source: "/d/c.mov" });

  it("selects them through every way into the selection", () => {
    const { result } = renderHook(() => useFileSelection(), {
      wrapper: ({ children }) => <FileSelectionProvider>{children}</FileSelectionProvider>,
    });
    act(() => result.current.replaceSelection([remoteFile]));
    act(() => result.current.toggleFolderSelection(remoteFolder));
    act(() => result.current.toggleFileSelection(recent));
    expect(result.current.selectedFiles.map((f) => f.name)).toEqual(["a.jpg", "Trip", "b.mp4"]);
    act(() => result.current.replaceSelection([remoteFile, remoteFolder, recent, uploading]));
    expect(result.current.selectedFiles.map((f) => f.name)).toEqual(["a.jpg", "Trip", "b.mp4"]);
  });

  it("keeps a row that is still uploading out", () => {
    expect(isSelectableRow(remoteFile)).toBe(true);
    expect(isSelectableRow(remoteFolder)).toBe(true);
    expect(isSelectableRow(recent)).toBe(true);
    expect(isSelectableRow(uploading)).toBe(false);
  });
});

describe("going to another folder", () => {
  it("lets go of the selection, and staying keeps it", () => {
    let picked: string[] = [];
    let replace: (files: readonly FormattedUserFile[]) => void = () => {};
    const Probe = () => {
      const selection = useFileSelection();
      picked = selection.selectedFiles.map((f) => f.name);
      replace = selection.replaceSelection;
      return null;
    };
    const at = (place: string) => (
      <FileSelectionProvider place={place}>
        <Probe />
      </FileSelectionProvider>
    );
    const { rerender } = render(at("Docs/"));
    act(() => replace([folder]));
    rerender(at("Docs/"));
    expect(picked).toEqual(["Work"]);
    rerender(at("Docs/Work"));
    expect(picked).toEqual([]);
  });
});
