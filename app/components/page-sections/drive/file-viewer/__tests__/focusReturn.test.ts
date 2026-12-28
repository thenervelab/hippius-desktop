import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const layout = readFileSync(join(here, "../FileViewerLayout.tsx"), "utf8");

// Closing the viewer must put focus back on the row (or result) that opened
// it, unless a dialog the viewer handed over to has already taken focus.
describe("the viewer returns focus to what opened it", () => {
  it("remembers the focused element when it opens", () => {
    expect(layout).toMatch(/document\.activeElement/);
  });

  it("restores it on close through the dialog's own hook", () => {
    expect(layout).toMatch(/onCloseAutoFocus=\{returnFocusToOpener\}/);
    expect(layout).toMatch(/opener\.focus\(/);
  });

  it("leaves focus alone when another dialog already has it", () => {
    expect(layout).toMatch(/active !== document\.body\) return/);
  });
});
