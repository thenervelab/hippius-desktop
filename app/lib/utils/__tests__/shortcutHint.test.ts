import { describe, expect, it } from "vitest";

import { modKeyAria, modKeyHint } from "../shortcutHint";
import { refreshShortcutHint } from "@/app/lib/hooks/useRefreshShortcut";

// One spelling for every shortcut the app shows: the search field once said
// "Ctrl F" beside menus saying "Ctrl+N" and "Ctrl+R".
describe("modKeyHint", () => {
  it("writes the Mac glyph then the key", () => {
    expect(modKeyHint("f", true)).toBe("\u2318F");
    expect(modKeyHint("\\", true)).toBe("\u2318\\");
  });

  it("writes Ctrl+ on Windows and Linux", () => {
    expect(modKeyHint("N", false)).toBe("Ctrl+N");
    expect(modKeyHint("k", false)).toBe("Ctrl+K");
  });

  it("is what the refresh hint uses, so menus agree with the search field", () => {
    expect(refreshShortcutHint(false)).toBe(modKeyHint("R", false));
    expect(refreshShortcutHint(true)).toBe(modKeyHint("R", true));
  });

  it("names the keys for screen readers", () => {
    expect(modKeyAria("n", true)).toBe("Meta+N");
    expect(modKeyAria("n", false)).toBe("Control+N");
  });
});
