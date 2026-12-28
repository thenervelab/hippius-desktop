import { describe, expect, it } from "vitest";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { folderTotals } from "../folderTotals";

const row = (over: Partial<FormattedUserFile>) => ({ name: "a", isFolder: false, ...over }) as FormattedUserFile;

describe("folderTotals", () => {
  it("adds the sizes up and counts the files", () => {
    expect(folderTotals([row({ size: 1_000_000 }), row({ size: 2_500_000 })], true)).toEqual({
      size: "3.5 MB",
      files: 2,
    });
  });

  it("does not count files where a folder holds some nobody counted", () => {
    expect(folderTotals([row({ isFolder: true, size: 1_000_000 }), row({ size: 1_000_000 })], true)).toEqual({
      size: "2 MB",
    });
  });

  it("gives no size while one row does not know its own", () => {
    expect(folderTotals([row({ size: undefined }), row({ size: 5 })], true)).toEqual({ files: 2 });
  });

  it("counts an empty file as nothing, and a folder that says 0 as unknown", () => {
    expect(folderTotals([row({ size: 0 }), row({ size: 5 })], true)).toEqual({ size: "5 B", files: 2 });
    expect(folderTotals([row({ isFolder: true, size: 0 }), row({ size: 5 })], true)).toEqual({});
  });

  it("says nothing about a folder it holds one page of, or an empty one", () => {
    expect(folderTotals([row({ size: 5 })], false)).toEqual({});
    expect(folderTotals([], true)).toEqual({});
  });
});
