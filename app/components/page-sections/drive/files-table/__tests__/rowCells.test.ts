import { describe, expect, it } from "vitest";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { sizeText } from "../rowCells";

const row = (over: Partial<FormattedUserFile>) => ({ name: "a", isFolder: false, ...over }) as FormattedUserFile;

describe("sizeText", () => {
  it("says 0 B for an empty file and for a folder known to be empty", () => {
    expect(sizeText(row({ size: 0 }))).toBe("0 B");
    expect(sizeText(row({ isFolder: true, size: 0, fileCount: 0 }))).toBe("0 B");
  });

  it("says it does not know where nothing was measured", () => {
    expect(sizeText(row({ size: undefined }))).toBe("\u2014");
    expect(sizeText(row({ isFolder: true, size: 0 }))).toBe("\u2014");
  });
});
