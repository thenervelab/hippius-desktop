import { describe, expect, it } from "vitest";

import { keyboardShortcutGroups } from "../keyboardShortcuts";

const rowsOf = (mac: boolean) => keyboardShortcutGroups(mac).flatMap((g) => g.rows);
const keysFor = (mac: boolean, action: string) => rowsOf(mac).find((r) => r.action === action)?.keys;

describe("the keyboard shortcuts list", () => {
  it("writes each shortcut as the rest of the app does", () => {
    expect(keysFor(true, "Search files")).toEqual(["\u2318F", "\u2318K"]);
    expect(keysFor(false, "Search files")).toEqual(["Ctrl+F", "Ctrl+K"]);
    expect(keysFor(false, "Hide or show the sidebar")).toEqual(["Ctrl+\\"]);
    expect(keysFor(true, "Open")).toEqual(["Return"]);
    expect(keysFor(false, "Open")).toEqual(["Enter"]);
  });

  it("has the same rows on every platform, each with a key", () => {
    expect(rowsOf(true).map((r) => r.action)).toEqual(rowsOf(false).map((r) => r.action));
    for (const row of rowsOf(false)) expect(row.keys.length).toBeGreaterThan(0);
  });
});
