import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const header = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../DriveHeader.tsx"),
  "utf8",
);

/**
 * The breadcrumb row of the drive (non-recent) layout, from its own opening
 * tag to the files panel under it.
 */
const ROW_START = header.indexOf('"flex w-full min-w-0 flex-wrap items-center gap-x-4');
const toolbarRow = header.slice(ROW_START, header.indexOf("<FilesPanel", ROW_START));

/**
 * The toolbar sits at the right edge, and must not move as you go deeper.
 *
 * `justify-between` cannot express that: it pushes the two groups apart on a
 * shared line, but on a wrapped line the actions are the only group and it
 * leaves them at the START. So the same buttons sat right at shallow depths
 * and left at deeper ones. `ml-auto` belongs to the actions group itself, so
 * it holds the right edge on whichever line the group lands on.
 */
describe("the drive header's toolbar row", () => {
  it("was actually found", () => {
    expect(ROW_START).toBeGreaterThan(-1);
    expect(toolbarRow.length).toBeGreaterThan(50);
  });

  it("holds the right edge without justify-between", () => {
    expect(toolbarRow).not.toContain("justify-between");
    expect(toolbarRow).toContain("ml-auto");
  });

  // A deep breadcrumb has to be able to wrap: the alternative is a row that
  // overflows horizontally, which the app forbids at every width.
  it("still wraps", () => {
    expect(toolbarRow).toContain("flex-wrap");
  });

  // Wrapped rows need vertical spacing too; a single `gap` that only reads as
  // horizontal leaves the two lines touching.
  it("spaces the wrapped lines apart", () => {
    expect(toolbarRow).toMatch(/gap-y-\d/);
  });
});

/** A Viewer is offered no way to write: no upload dialog is mounted for one. */
describe("the header's uploads on a read-only drive", () => {
  it("go through the shared gate", () => {
    expect(header).toContain("isReadOnlyDrive,");
    expect(header).toContain('uploadAction === "enabled" && (');
  });
});
