import { describe, expect, it } from "vitest";

import { foldersFirst } from "../foldersFirst";

const row = (name: string, isFolder: boolean) => ({ original: { name, isFolder } });

describe("foldersFirst", () => {
  it("puts folders above files and keeps the order inside each group", () => {
    const rows = [row("b.png", false), row("Docs", true), row("a.zip", false), row("Apps", true)];
    expect(foldersFirst(rows).map((r) => r.original.name)).toEqual(["Docs", "Apps", "b.png", "a.zip"]);
  });

  it("leaves a list of one kind as it is", () => {
    const rows = [row("b", false), row("a", false)];
    expect(foldersFirst(rows)).toEqual(rows);
  });
});
