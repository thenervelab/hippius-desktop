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

/** The rules inside one media query: from it to the next one. */
function mediaBlock(css: string, query: RegExp): string {
  const at = css.search(query);
  if (at === -1) return "";
  const rest = css.slice(at + 1);
  // A query starts a line; the selectors inside spell it "\\@media".
  const next = rest.search(/^@media/m);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("redesign classes that must reach the stylesheet", () => {
  // Short windows: two height ranges that never overlap, so the rail's
  // tiles shrink below 760px whatever order the rules are written in.
  it("shrinks the rail's tiles on short windows, in two separate ranges", async () => {
    const css = await compile("components/sidebar/RailTile.tsx");
    expect(mediaBlock(css, /@media\s*\(min-height:\s*761px\)\s*and\s*\(max-height:\s*900px\)/)).toMatch(
      /min-h-11[^{]*\{\s*min-height:\s*2\.75rem/,
    );
    expect(mediaBlock(css, /@media\s*\(max-height:\s*760px\)/)).toMatch(/min-h-\\\[38px\\\][^{]*\{\s*min-height:\s*38px/);
  });

  it("shows the top bar's plan chip on windows from 1180px", async () => {
    const css = await compile("components/top-bar/TopBarActions.tsx");
    expect(css).toMatch(/@media\s*\(min-width:\s*1180px\)\s*\{[^}]*display:\s*block/);
  });

  // The plan cards' columns are container queries on the page's scroll
  // area: a plugin class that did not compile would leave one column.
  it("lays the plan cards out by the content area's width", async () => {
    const css = await compile("components/page-sections/drive-plans/DrivePlansGrid.tsx");
    expect(css).toMatch(/@container\s*\(min-width:\s*32rem\)\s*\{[^}]*grid-template-columns:\s*repeat\(2,/);
    expect(css).toMatch(/@container\s*\(min-width:\s*36rem\)\s*\{[^}]*grid-template-columns:\s*repeat\(3,/);
    expect(css).toMatch(/@container\s*\(min-width:\s*56rem\)\s*\{[^}]*grid-template-columns:\s*repeat\(4,/);
    expect(css).toMatch(/@container\s*\(min-width:\s*72rem\)\s*\{[^}]*grid-template-columns:\s*repeat\(5,/);
  });

  it("dims the page behind a sheet, in both themes", async () => {
    const css = await compile("components/ui/Sheet.tsx");
    expect(css).toMatch(/background-color:\s*rgb\(0 0 0 \/ 0\.2\)/);
    expect(css).toMatch(/background-color:\s*rgb\(0 0 0 \/ 0\.5\)/);
  });

  // The palette uses the app's one backdrop colour, which each theme sets.
  it("dims the page behind the search palette, in both themes", async () => {
    const palette = await compile("components/sidebar/SidebarSearchModal.tsx");
    expect(palette).toMatch(/\.bg-drive-backdrop\s*\{[^}]*background-color:[^;]*var\(--drive-backdrop\)/);
    const globals = readFileSync(path.resolve(__dirname, "../..", "globals.css"), "utf8");
    const backdrops = [...globals.matchAll(/--drive-backdrop:\s*rgba\(0, 0, 0, (0\.\d+)\)/g)].map((m) => Number(m[1]));
    expect(backdrops).toHaveLength(2);
    for (const alpha of backdrops) expect(alpha).toBeGreaterThanOrEqual(0.4);
  });

  it("puts a video on black, and shades its play mark on a card", async () => {
    const player = await compile("components/page-sections/drive/file-preview/VideoPreviewBody.tsx");
    expect(player).toMatch(/background-color:\s*rgb\(0 0 0 \/ var\(--tw-bg-opacity/);
    const card = await compile("components/page-sections/drive/card-view/FileCard.tsx");
    expect(card).toMatch(/background-color:\s*rgb\(0 0 0 \/ 0\.3\)/);
  });

  it("carries the page's colour past the window while the sidebar opens, in both themes", async () => {
    const css = await compile("components/shell/MainColumn.tsx");
    expect(css).toMatch(/12\.625rem 0 0 0 (var\(--tw-shadow-color|rgb\(var\(--grey-light-200\))/);
    expect(css).toMatch(/12\.625rem 0 0 0 (var\(--tw-shadow-color|rgb\(var\(--black-900\))/);
  });

  it("keeps the sidebar under a dialog's backdrop", async () => {
    const z = (css: string, name: string) => css.match(new RegExp(`\\.z-${name} \\{[^}]*z-index: (\\S+)`))?.[1].replace(";", "");
    const sidebar = z(await compile("components/shell/SidebarSlot.tsx"), "chrome");
    const backdrop = z(await compile("components/ui/Dialog.tsx"), "backdrop");
    expect(sidebar).toBeTruthy();
    const globals = readFileSync(path.resolve(__dirname, "../../globals.css"), "utf8");
    const value = (token: string) => Number(globals.match(new RegExp(`--z-${token}:\\s*(\\d+)`))![1]);
    expect(backdrop).toBeTruthy();
    expect(value("chrome")).toBeLessThanOrEqual(value("backdrop"));
  });

  // The rail is wide enough for the macOS window buttons (12px in, 60px
  // across), and grows with them zoomed out; the page clears it by as much.
  it("keeps the macOS window buttons inside the collapsed rail, at every zoom", async () => {
    const css = await compile("components/shell/sidebarWidth.ts");
    expect(css).toMatch(/width:\s*max\(84px,\s*calc\(84px \* var\(--zoom-inverse,\s*1\)\)\)/);
    expect(css).toMatch(/margin-left:\s*max\(84px,\s*calc\(84px \* var\(--zoom-inverse,\s*1\)\)\)/);
    expect(css).toMatch(/width:\s*16\.4375rem/);
    expect(css).toMatch(/margin-left:\s*16\.4375rem/);
  });

  it("draws the rail's tiles 46px tall at the least, 44px on a short window, on a short window too", async () => {
    const css = await compile("components/sidebar/RailTile.tsx");
    expect(css).toMatch(/\.min-h-\\\[46px\\\]\s*\{\s*min-height:\s*46px/);
    // A short window is 761 to 900px tall; below that the tiles shrink again.
    expect(mediaBlock(css, /@media\s*\(min-height:\s*761px\)\s*and\s*\(max-height:\s*900px\)/)).toMatch(
      /min-h-11[^{]*\{\s*min-height:\s*2\.75rem/,
    );
  });
});
