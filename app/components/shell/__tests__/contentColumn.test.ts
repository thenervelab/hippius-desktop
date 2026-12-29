import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CONTENT_COLUMN_MAX_W } from "../contentColumn";

const read = (...parts: string[]) => readFileSync(join(process.cwd(), "app", ...parts), "utf8");

// On a very wide window the content column stops growing and is centred; the
// top bar's row must stop at the same width, or the page name sits far left
// of the content and the bell far right of it.
describe("the content column's width", () => {
  it("caps the page and the top bar's row with the same value", () => {
    expect(CONTENT_COLUMN_MAX_W).toMatch(/^max-w-\[\d+px\]$/);
    expect(read("(pages)", "ResponsiveContent.tsx")).toContain("CONTENT_COLUMN_MAX_W");
    expect(read("components", "top-bar", "index.tsx")).toContain("CONTENT_COLUMN_MAX_W");
  });

  it("is written once, not as a second literal", () => {
    expect(read("(pages)", "ResponsiveContent.tsx")).not.toContain("max-w-[1800px]");
    expect(read("components", "top-bar", "index.tsx")).not.toContain("max-w-[1800px]");
  });
});
