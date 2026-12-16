import { describe, expect, it } from "vitest";
import { matchesTrashSearch, sizeLabel, trashViewState, visibleTrashRows } from "../trashRows";
import { moreFilesLabel } from "../TrashFolderRows";

const r = (label: string, itemId: string, name: string) => ({ label, itemId, name });

describe("Trash rows", () => {
  it("matches the search by name, any case, and every row on an empty search", () => {
    expect(matchesTrashSearch({ name: "Holiday.JPG" }, "holi")).toBe(true);
    expect(matchesTrashSearch({ name: "report.pdf" }, "  ")).toBe(true);
    expect(matchesTrashSearch({ name: "report.pdf" }, "holi")).toBe(false);
  });

  it("shows the chosen drive's rows that match, without the ones on their way out", () => {
    const items = [r("a", "1", "one.txt"), r("b", "2", "two.txt"), r("a", "3", "three.txt")];
    const shown = (drive: string, search: string, leaving: string[] = []) =>
      visibleTrashRows(items, { drive, allDrives: "*", search, leaving: new Set(leaving) }).map((x) => x.itemId);
    expect(shown("*", "")).toEqual(["1", "2", "3"]);
    expect(shown("a", "")).toEqual(["1", "3"]);
    expect(shown("*", "TH")).toEqual(["3"]);
    expect(shown("*", "", ["a::1"])).toEqual(["2", "3"]);
  });

  it("never says Trash is empty before a fresh list has loaded", () => {
    expect(trashViewState({ fresh: false, isError: false, total: 0, shown: 0 })).toBe("loading");
    expect(trashViewState({ fresh: true, isError: false, total: 0, shown: 0 })).toBe("empty");
    expect(trashViewState({ fresh: true, isError: false, total: 3, shown: 0 })).toBe("no-matches");
    expect(trashViewState({ fresh: true, isError: false, total: 3, shown: 2 })).toBe("table");
    expect(trashViewState({ fresh: true, isError: true, total: 3, shown: 3 })).toBe("error");
  });

  it("counts the files a folder holds beyond those listed", () => {
    expect(moreFilesLabel(1)).toBe("1 more file");
    expect(moreFilesLabel(1204)).toBe("1,204 more files");
  });

  it("shows a folder's size in bytes, not its file count", () => {
    const bytes = (n: number) => `${n} B`;
    expect(sizeLabel({ isFolder: true, fileCount: 14, totalBytes: 2048 }, bytes)).toBe("2048 B");
    expect(sizeLabel({ isFolder: true, fileCount: 0, totalBytes: 0 }, bytes)).toBe("Empty");
    expect(sizeLabel({ isFolder: false, fileCount: 0, totalBytes: 10 }, bytes)).toBe("10 B");
  });
});
