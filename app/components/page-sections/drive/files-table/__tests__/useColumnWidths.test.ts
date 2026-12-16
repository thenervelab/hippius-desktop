import { beforeEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";

import { useColumnWidths } from "../useColumnWidths";

const KEY = "filesTable_baseColumnWidths_v5_main";
const widths = (showUploadedBy = false) =>
  renderHook(() => useColumnWidths({ isRecentFiles: false, showUploadedBy })).result.current.columnWidths;
const total = (w: Record<string, number>) => Object.values(w).reduce((sum, n) => sum + n, 0);

beforeEach(() => localStorage.clear());

describe("useColumnWidths", () => {
  it("fills the row, with and without Added by", () => {
    expect(total(widths())).toBe(100);
    expect(widths()).not.toHaveProperty("added_by");
    expect(total(widths(true))).toBe(100);
    expect(widths(true)).toHaveProperty("added_by");
  });

  it("drops the checkbox column an older build stored, and fills the row again", () => {
    localStorage.setItem(KEY, JSON.stringify({ selection: 4, name: 57, size: 10, date_uploaded: 15, type: 10, actions: 4 }));
    const stored = widths();
    expect(stored).not.toHaveProperty("selection");
    expect(total(stored)).toBeCloseTo(100);
  });

  it("keeps the reader's own widths, and starts over on an unreadable value", () => {
    localStorage.setItem(KEY, JSON.stringify({ name: 50, size: 21, date_uploaded: 15, type: 10, actions: 4 }));
    expect(widths().name).toBe(50);
    localStorage.setItem(KEY, "not json");
    expect(total(widths())).toBe(100);
  });
});
