// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "tailwindcss";

import tailwindConfig from "../../../tailwind.config";

// postcss comes with Tailwind rather than being our own dependency.
const require = createRequire(import.meta.url);
const postcss = createRequire(require.resolve("tailwindcss"))("postcss");

// A class Tailwind cannot generate fails silently: no error, the style is
// just absent. These run the real config over the real source and look for
// the rule, for classes where that has hidden something on screen.
async function compile(file: string): Promise<string> {
  const raw = readFileSync(path.resolve(__dirname, "../..", file), "utf8");
  const result = await postcss([
    tailwindcss({ ...tailwindConfig, content: [{ raw, extension: "tsx" }] }),
  ]).process("@tailwind utilities;", { from: undefined });
  return result.css;
}

describe("redesign classes that must reach the stylesheet", () => {
  it("shows the top bar's plan chip on windows from 1180px", async () => {
    const css = await compile("components/top-bar/TopBarActions.tsx");
    expect(css).toMatch(/@media\s*\(min-width:\s*1180px\)\s*\{[^}]*display:\s*block/);
  });

  it("dims the page behind a sheet, in both themes", async () => {
    const css = await compile("components/ui/Sheet.tsx");
    expect(css).toMatch(/background-color:\s*rgb\(0 0 0 \/ 0\.2\)/);
    expect(css).toMatch(/background-color:\s*rgb\(0 0 0 \/ 0\.5\)/);
  });

  it("puts a video on black, and shades its play mark on a card", async () => {
    const player = await compile("components/page-sections/drive/file-preview/VideoPreviewBody.tsx");
    expect(player).toMatch(/background-color:\s*rgb\(0 0 0 \/ var\(--tw-bg-opacity/);
    const card = await compile("components/page-sections/drive/card-view/FileCard.tsx");
    expect(card).toMatch(/background-color:\s*rgb\(0 0 0 \/ 0\.3\)/);
  });

  it("keeps the collapsed macOS top bar clear of the window buttons", async () => {
    const css = await compile("lib/utils/platformChrome.ts");
    expect(css).toMatch(/padding-left:\s*max\(12px,\s*calc\(80px \* var\(--zoom-inverse,\s*1\) - 3\.8125rem\)\)/);
  });
});
