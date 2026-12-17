import { describe, expect, it } from "vitest";
import { activeTrashFilterCount, matchesTrashFilters, matchesTrashSearch, sizeLabel, trashViewState, visibleTrashRows } from "../trashRows";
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

describe("matchesTrashFilters", () => {
  const at = (y: number, m: number, d: number, h = 12) => Math.floor(new Date(y, m - 1, d, h).getTime() / 1000);
  const item = (name: string, totalBytes: number, trashedAt = at(2026, 12, 10), isFolder = false) => ({ name, totalBytes, trashedAt, isFolder });

  it("passes every row when no filter is set", () => {
    expect(matchesTrashFilters(item("a.pdf", 1), {})).toBe(true);
    expect(matchesTrashFilters(item("Old", 1, undefined, true), { fileSizes: [] })).toBe(true);
  });

  it("keeps one extension, any case, and leaves folders out", () => {
    expect(matchesTrashFilters(item("Report.PDF", 1), { fileExtension: "pdf" })).toBe(true);
    expect(matchesTrashFilters(item("report.pdf.zip", 1), { fileExtension: "pdf" })).toBe(false);
    expect(matchesTrashFilters(item("pdf", 1), { fileExtension: "pdf" })).toBe(false);
    expect(matchesTrashFilters(item("Old.pdf", 1, undefined, true), { fileExtension: "pdf" })).toBe(false);
  });

  it("reads the Size pill's buckets as Rust does, several meaning one or the other", () => {
    const small = item("a", 999_999);
    const medium = item("b", 1_000_000);
    const large = item("c", 100_000_001);
    const huge = item("d", 1_000_000_001);
    expect([small, medium, large, huge].map((r) => matchesTrashFilters(r, { fileSizes: [1] }))).toEqual([true, false, false, false]);
    expect([small, medium, large, huge].map((r) => matchesTrashFilters(r, { fileSizes: [1_000_000, 1_000_000_000] }))).toEqual([false, true, false, true]);
    expect(matchesTrashFilters(item("e", 100_000_000), { fileSizes: [100_000_000] })).toBe(false);
    expect(matchesTrashFilters(item("e", 5_000), { fileSizes: [4_000] })).toBe(true);
  });

  it("keeps what went to Trash on the chosen days, whole local days", () => {
    const range = { from: "2026-12-10", to: "2026-12-11" };
    expect(matchesTrashFilters(item("a", 1, at(2026, 12, 10, 0)), { deletedBetween: range })).toBe(true);
    expect(matchesTrashFilters(item("a", 1, at(2026, 12, 11, 23)), { deletedBetween: range })).toBe(true);
    expect(matchesTrashFilters(item("a", 1, at(2026, 12, 12, 0)), { deletedBetween: range })).toBe(false);
    expect(matchesTrashFilters(item("a", 1, at(2026, 12, 9, 23)), { deletedBetween: range })).toBe(false);
  });

  it("counts the filters set", () => {
    expect(activeTrashFilterCount({})).toBe(0);
    expect(activeTrashFilterCount({ fileSizes: [] })).toBe(0);
    expect(activeTrashFilterCount({ fileExtension: "pdf", fileSizes: [1], deletedBetween: { from: "2026-12-01", to: "2026-12-02" } })).toBe(3);
  });
});
