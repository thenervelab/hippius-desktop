import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "../../../globals.css"), "utf8");
const start = css.indexOf("@media (prefers-reduced-motion: reduce) {\n  *:not(");
const block = css.slice(start, css.indexOf("\n}", start));

// With Reduce motion on, skeleton pulses and entrances stand still in their
// final state, app-wide; what says "still working" keeps moving.
describe("reduced motion", () => {
  it("stops the app's animations at their end", () => {
    expect(block).toMatch(/animation-duration:\s*1ms !important/);
    expect(block).toMatch(/animation-iteration-count:\s*1 !important/);
  });

  it("keeps spinners and the indeterminate bar moving", () => {
    expect(block).toContain(":not(.animate-spin)");
    expect(block).toContain(":not(.animate-indeterminate-sweep)");
  });
});
