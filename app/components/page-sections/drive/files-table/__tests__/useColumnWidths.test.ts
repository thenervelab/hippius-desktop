import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, renderHook } from "@testing-library/react";

import { dragColumns, fileTableColumnIds, useColumnWidths } from "../useColumnWidths";

const KEY = "filesTable_columnPx_v6";
const hook = (showUploadedBy = false, showLocation = false) =>
  renderHook(() => useColumnWidths({ showUploadedBy, showLocation })).result;

beforeEach(() => localStorage.clear());

describe("useColumnWidths", () => {
  it("has the design's columns, and Added by only in a shared drive", () => {
    expect(hook().current.columnIds).toEqual(["name", "size", "date_uploaded", "actions"]);
    expect(hook(true).current.columnIds).toEqual(["name", "size", "added_by", "date_uploaded", "actions"]);
  });

  it("puts Location right after the name on a list that mixes drives, as Drive web does", () => {
    expect(hook(false, true).current.columnIds).toEqual(["name", "location", "size", "date_uploaded", "actions"]);
    // The same array each time, so a resize handler keyed on it stays put.
    expect(fileTableColumnIds(false, true)).toBe(fileTableColumnIds(false, true));
  });

  it("sets no width until somebody drags one, so the design's hold", () => {
    expect(hook().current.widths).toEqual({});
  });

  it("keeps the reader's own widths, and starts over on an unreadable value", () => {
    localStorage.setItem(KEY, JSON.stringify({ size: 140, date_uploaded: 9999, name: 500, type: 90 }));
    expect(hook().current.widths).toEqual({ size: 140, date_uploaded: 480 });
    localStorage.setItem(KEY, "not json");
    expect(hook().current.widths).toEqual({});
  });

  it("leaves out Added by's width where the column is not shown", () => {
    localStorage.setItem(KEY, JSON.stringify({ added_by: 200 }));
    expect(hook().current.widths).toEqual({});
    expect(hook(true).current.widths).toEqual({ added_by: 200 });
  });

  it("keeps Location's width only where the column is shown", () => {
    localStorage.setItem(KEY, JSON.stringify({ location: 220 }));
    expect(hook().current.widths).toEqual({});
    expect(hook(false, true).current.widths).toEqual({ location: 220 });
  });

  it("follows the pointer and remembers where it was let go", () => {
    const row = document.createElement("tr");
    for (const width of [600, 114, 152, 28]) {
      const th = document.createElement("th");
      Object.defineProperty(th, "offsetWidth", { value: width });
      row.append(th);
    }
    const result = hook();
    act(() => result.current.handleResizeStart("size", 100, row.children[1] as HTMLElement));
    act(() => void fireEvent.mouseMove(document, { clientX: 120 }));
    expect(result.current.widths).toEqual({ size: 134, date_uploaded: 132 });
    act(() => void fireEvent.mouseUp(document));
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ size: 134, date_uploaded: 132 });
    expect(result.current.justResized).toBe(true);
    act(() => void fireEvent.mouseMove(document, { clientX: 300 }));
    expect(result.current.widths.size).toBe(134);
  });
});

describe("dragColumns", () => {
  const start = { name: 600, size: 114, date_uploaded: 152, actions: 28 };
  const columns = fileTableColumnIds(false);

  it("gives the name no width of its own: the column after it changes", () => {
    expect(dragColumns(columns, start, "name", 30)).toEqual({ size: 84 });
  });

  it("stops at each column's least width", () => {
    expect(dragColumns(columns, start, "name", 500)).toEqual({ size: 72 });
    expect(dragColumns(columns, start, "name", -5000)).toEqual({ size: 514 });
    expect(dragColumns(columns, start, "size", 500)).toEqual({ size: 162, date_uploaded: 104 });
  });

  it("does nothing on the last column, which has only the menu after it", () => {
    expect(dragColumns(columns, start, "date_uploaded", 20)).toBeNull();
  });
});
