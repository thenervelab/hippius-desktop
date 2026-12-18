import { describe, expect, it } from "vitest";
import { isDeleteKey, selectionAfterRemoval, stepForKey, stepSelection } from "../notificationSelection";

const ids = [10, 20, 30, 40];

describe("stepSelection", () => {
  it("moves one at a time and stops at either end", () => {
    expect(stepSelection(ids, 20, "next")).toBe(30);
    expect(stepSelection(ids, 20, "previous")).toBe(10);
    expect(stepSelection(ids, 40, "next")).toBe(40);
    expect(stepSelection(ids, 10, "previous")).toBe(10);
  });

  it("jumps to the ends", () => {
    expect(stepSelection(ids, 20, "first")).toBe(10);
    expect(stepSelection(ids, 20, "last")).toBe(40);
  });

  it("starts at the top from nothing, or from one the list does not show", () => {
    expect(stepSelection(ids, null, "next")).toBe(10);
    expect(stepSelection(ids, null, "previous")).toBe(10);
    expect(stepSelection(ids, 99, "next")).toBe(10);
  });

  it("has nothing to land on in an empty list", () => {
    expect(stepSelection([], null, "next")).toBeNull();
    expect(stepSelection([], 10, "last")).toBeNull();
  });
});

describe("selectionAfterRemoval", () => {
  it("takes the one that moved into the removed one's place", () => {
    // 20 was at index 1 and is gone: 30 now sits there.
    expect(selectionAfterRemoval([10, 30, 40], 1)).toBe(30);
  });

  it("takes the one before when the last went", () => {
    expect(selectionAfterRemoval([10, 20, 30], 3)).toBe(30);
  });

  it("selects nothing once the list is empty", () => {
    expect(selectionAfterRemoval([], 0)).toBeNull();
  });
});

describe("keys", () => {
  it("reads the arrows, Home and End as steps, and nothing else", () => {
    expect(stepForKey("ArrowDown")).toBe("next");
    expect(stepForKey("ArrowUp")).toBe("previous");
    expect(stepForKey("Home")).toBe("first");
    expect(stepForKey("End")).toBe("last");
    expect(stepForKey("ArrowLeft")).toBeNull();
    expect(stepForKey("j")).toBeNull();
  });

  const key = (k: string, mods: Partial<Record<"altKey" | "shiftKey" | "ctrlKey" | "metaKey", boolean>> = {}) => ({
    key: k,
    altKey: false,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    ...mods,
  });

  it("deletes on Delete, Backspace and Cmd Backspace, as Mail", () => {
    expect(isDeleteKey(key("Delete"))).toBe(true);
    expect(isDeleteKey(key("Backspace"))).toBe(true);
    expect(isDeleteKey(key("Backspace", { metaKey: true }))).toBe(true);
  });

  it("leaves Shift and Option deletes alone", () => {
    expect(isDeleteKey(key("Backspace", { altKey: true }))).toBe(false);
    expect(isDeleteKey(key("Delete", { shiftKey: true }))).toBe(false);
    expect(isDeleteKey(key("Enter"))).toBe(false);
  });
});
