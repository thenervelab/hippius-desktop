import { describe, expect, it } from "vitest";
import {
  hidePlaces,
  isPendingRemoval,
  removalOf,
  showPlaces,
  withoutPendingRemovals,
  type PendingRemoval,
} from "../pendingRemovals";

const NOW = 1_000_000;
const entry = (label: string, path: string, until = NOW + 1000): PendingRemoval => ({ label, path, until });

describe("pending removals", () => {
  it("hides the row at that place, and the rows inside a hidden folder", () => {
    const entries = [entry("docs", "Work/Trip")];
    expect(isPendingRemoval(entries, "docs", "Work/Trip", NOW)).toBe(true);
    expect(isPendingRemoval(entries, "docs", "Work/Trip/1.jpg", NOW)).toBe(true);
    // A lookalike sibling and the parent stay.
    expect(isPendingRemoval(entries, "docs", "Work/Trip Photos", NOW)).toBe(false);
    expect(isPendingRemoval(entries, "docs", "Work", NOW)).toBe(false);
  });

  it("keeps the same path in another drive, and matches a row listed without a label", () => {
    const entries = [entry("docs", "a.txt")];
    expect(isPendingRemoval(entries, "photos", "a.txt", NOW)).toBe(false);
    expect(isPendingRemoval(entries, undefined, "a.txt", NOW)).toBe(true);
  });

  it("lets an entry lapse, so a row is never hidden for good", () => {
    const entries = [entry("docs", "a.txt", NOW - 1)];
    expect(isPendingRemoval(entries, "docs", "a.txt", NOW)).toBe(false);
  });

  it("spells paths one way", () => {
    expect(removalOf(null, "/Work\\a.txt/")).toEqual({ label: "", path: "Work/a.txt" });
    expect(isPendingRemoval([entry("docs", "Work/a.txt")], "docs", "/Work/a.txt", NOW)).toBe(true);
  });

  it("filters a list and returns the same list when nothing is hidden", () => {
    const rows = [{ p: "a.txt" }, { p: "b.txt" }];
    const place = (r: { p: string }) => ({ label: "docs", path: r.p });
    expect(withoutPendingRemovals(rows, [entry("docs", "a.txt")], place, NOW)).toEqual([{ p: "b.txt" }]);
    expect(withoutPendingRemovals(rows, [], place, NOW)).toBe(rows);
    expect(withoutPendingRemovals(rows, [entry("docs", "zzz")], place, NOW)).toBe(rows);
  });

  it("hides again with a new deadline and shows a place on its own", () => {
    const first = hidePlaces([], [removalOf("docs", "a.txt"), removalOf("docs", "b.txt")], NOW + 50, NOW);
    const settled = hidePlaces(first, [removalOf("docs", "a.txt")], NOW + 9000, NOW);
    expect(settled.filter((e) => e.path === "a.txt")).toEqual([entry("docs", "a.txt", NOW + 9000)]);
    expect(showPlaces(settled, [removalOf("docs", "b.txt")]).map((e) => e.path)).toEqual(["a.txt"]);
    // Lapsed entries are dropped as new ones come in.
    expect(hidePlaces([entry("docs", "old", NOW - 1)], [], NOW + 1, NOW)).toEqual([]);
  });
});
