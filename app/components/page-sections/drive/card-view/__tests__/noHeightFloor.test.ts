import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const source = (path: string) =>
  readFileSync(join(here, path), "utf8")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

/**
 * The drive's file box ends at its last row, in cards as in the list. A
 * 700px floor on the card grid drew a tall empty box under a folder holding
 * two files. Nothing needs the space: Finder drops land anywhere in the
 * window and in-app moves land on folders. The loading skeletons keep their
 * floor, since they stand in for a list whose length is not known yet.
 * The room the floating selection bar needs goes after the box
 * (`SelectionBarRoom`), not inside it, or the box runs on past its rows.
 */
describe("the file box's height", () => {
  it.each([
    ["card view", "../index.tsx"],
    ["list view", "../../files-table/index.tsx"],
  ])("has no minimum height in the %s", (_, path) => {
    expect(source(path).match(/min-h-\[[^\]]+\]/g) ?? []).toEqual([]);
  });

  it("keeps the selection bar's room out of the list's box", () => {
    expect(source("../../files-table/index.tsx")).not.toMatch(/selectedFiles.length > 0 && "m[bt]-/);
  });
});
