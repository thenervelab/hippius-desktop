import { describe, expect, it } from "vitest";
import {
  getSidebarSearchView,
  searchRowDriveName,
  searchRowLocation,
  type SidebarSearchViewInput,
} from "../sidebarSearchState";

const base: SidebarSearchViewInput = {
  hasQuery: false,
  isFetching: false,
  resultCount: 0,
  recentLoading: false,
  recentCount: 0,
};

describe("getSidebarSearchView", () => {
  // --- empty query → recent-uploads branch ---
  it("shows recent uploads when the query is empty and recents exist", () => {
    expect(getSidebarSearchView({ ...base, recentCount: 7 })).toBe("recent");
  });

  it("prefers cached recents over the loading state during a refetch", () => {
    expect(
      getSidebarSearchView({ ...base, recentCount: 3, recentLoading: true }),
    ).toBe("recent");
  });

  it("shows the recent loading state when nothing is cached yet", () => {
    expect(getSidebarSearchView({ ...base, recentLoading: true })).toBe(
      "recent-loading",
    );
  });

  it("shows the recent empty state once recents settle with no rows", () => {
    expect(getSidebarSearchView(base)).toBe("recent-empty");
  });

  it("says the recents could not be read, unless earlier ones are still here", () => {
    expect(getSidebarSearchView({ ...base, recentFailed: true })).toBe("recent-failed");
    expect(getSidebarSearchView({ ...base, recentFailed: true, recentCount: 3 })).toBe("recent");
  });

  // --- active query → search branch ---
  it("shows results when a query has matches", () => {
    expect(
      getSidebarSearchView({ ...base, hasQuery: true, resultCount: 5 }),
    ).toBe("results");
  });

  it("prefers results over the skeleton while a refetch is in flight", () => {
    expect(
      getSidebarSearchView({
        ...base,
        hasQuery: true,
        resultCount: 5,
        isFetching: true,
      }),
    ).toBe("results");
  });

  it("shows the skeleton while fetching with no results yet", () => {
    expect(
      getSidebarSearchView({ ...base, hasQuery: true, isFetching: true }),
    ).toBe("skeleton");
  });

  it("shows no-results once a query settles with zero matches", () => {
    expect(getSidebarSearchView({ ...base, hasQuery: true })).toBe(
      "no-results",
    );
  });

  // --- query below the server's minimum term length ---
  it("asks for more characters instead of claiming there are no results", () => {
    expect(
      getSidebarSearchView({ ...base, hasQuery: true, queryTooShort: true }),
    ).toBe("query-too-short");
  });

  it("keeps the hint over a stale fetch or stale rows from a longer query", () => {
    expect(
      getSidebarSearchView({
        ...base,
        hasQuery: true,
        queryTooShort: true,
        isFetching: true,
        resultCount: 4,
      }),
    ).toBe("query-too-short");
  });

  it("does not show the hint once the box is cleared", () => {
    expect(
      getSidebarSearchView({ ...base, queryTooShort: true, recentCount: 2 }),
    ).toBe("recent");
  });

  // The query branch ignores recent-uploads inputs entirely, and the
  // empty-query branch ignores search inputs — guards against a future edit
  // crossing the two source's signals.
  it("ignores recent signals while a query is active", () => {
    expect(
      getSidebarSearchView({
        ...base,
        hasQuery: true,
        resultCount: 2,
        recentCount: 9,
        recentLoading: true,
      }),
    ).toBe("results");
  });

  // Offline, the palette said "No matching results" for a search never run.
  it("says a search could not be run, not that nothing matched", () => {
    const failed = { ...base, hasQuery: true, searchFailed: true };
    expect(getSidebarSearchView(failed)).toBe("search-failed");
    expect(getSidebarSearchView({ ...failed, isFetching: true })).toBe("skeleton");
    expect(getSidebarSearchView({ ...failed, resultCount: 1 })).toBe("results");
  });
});

describe("where a search row lives", () => {
  it("names the drive by the folder it is synced to, then the row's folders", () => {
    const drive = searchRowDriveName("default", "My Drive");
    expect(searchRowLocation({ name: "report.pdf", actualFileName: "Work/2026/report.pdf" }, drive)).toBe(
      "My Drive / Work / 2026",
    );
  });

  it("is just the drive for a file at its top", () => {
    expect(searchRowLocation({ name: "a.png", actualFileName: "a.png" }, "Photos")).toBe("Photos");
  });

  it("falls back to the label for a drive not synced here", () => {
    expect(searchRowDriveName("Archive", undefined)).toBe("Archive");
  });

  it("never shows a shared drive's wire label as its name", () => {
    expect(searchRowDriveName("shared:5Abc~ff00", undefined)).toBe("Shared drive");
    expect(searchRowDriveName("shared:5Abc~ff00", "Team docs")).toBe("Team docs");
  });

  it("says nothing for a row with no drive", () => {
    expect(searchRowDriveName(undefined, undefined)).toBeNull();
    expect(searchRowLocation({ name: "a.txt" }, null)).toBeNull();
  });
});
