import { describe, expect, it } from "vitest";

import { opensSearchPalette } from "../searchShortcut";

const keys = (key: string, extra: Partial<KeyboardEvent> = {}) => ({
  key,
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...extra,
});

describe("the search palette's shortcut", () => {
  it("is Cmd or Ctrl and F everywhere", () => {
    expect(opensSearchPalette(keys("f"), false)).toBe(true);
    expect(opensSearchPalette(keys("F", { metaKey: false, ctrlKey: true }), true)).toBe(true);
  });

  // Cmd K did nothing outside Settings; in Settings it is the settings search's.
  it("is Cmd or Ctrl and K outside Settings only", () => {
    expect(opensSearchPalette(keys("k"), false)).toBe(true);
    expect(opensSearchPalette(keys("k", { metaKey: false, ctrlKey: true }), false)).toBe(true);
    expect(opensSearchPalette(keys("k"), true)).toBe(false);
    expect(opensSearchPalette(keys("k", { shiftKey: true }), false)).toBe(false);
  });

  it("needs the modifier", () => {
    expect(opensSearchPalette(keys("f", { metaKey: false }), false)).toBe(false);
    expect(opensSearchPalette(keys("k", { metaKey: false }), false)).toBe(false);
  });
});
