// A search or filters that leave nothing in a list: one line, as Trash says
// it, and one button that brings every file back.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import NoMatchingResults, { clearMatchLabel, noMatchTitle } from "../NoMatchingResults";

describe("NoMatchingResults", () => {
  it("names the search and offers Clear search", () => {
    const onClear = vi.fn();
    render(<NoMatchingResults searchTerm="zebra" onClear={onClear} />);
    expect(screen.getByText("Nothing matches “zebra”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("names what to clear when filters are on", () => {
    render(<NoMatchingResults searchTerm="zebra" hasActiveFilters onClear={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Clear search and filters" })).toBeInTheDocument();
  });

  it("says the filters match nothing when there is no search", () => {
    render(<NoMatchingResults hasActiveFilters onClear={vi.fn()} />);
    expect(screen.getByText("Nothing matches these filters")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("draws no button where nothing can clear it", () => {
    render(<NoMatchingResults searchTerm="zebra" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("asks for more letters before a search has run", () => {
    render(<NoMatchingResults searchTerm="z" searchTermTooShort onClear={vi.fn()} />);
    expect(screen.getByText("Keep typing")).toBeInTheDocument();
    expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument();
  });

  it("trims the search it names, and picks the button's words", () => {
    expect(noMatchTitle("  floor  ")).toBe("Nothing matches “floor”");
    expect(noMatchTitle("   ")).toBe("Nothing matches these filters");
    expect(clearMatchLabel(true, false)).toBe("Clear search");
    expect(clearMatchLabel(false, true)).toBe("Clear filters");
    expect(clearMatchLabel(true, true)).toBe("Clear search and filters");
  });
});
