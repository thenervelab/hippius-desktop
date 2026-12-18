import { describe, expect, it } from "vitest";

import { takesFiles } from "../SyncFolderSelect";
import type { DriveRole } from "@/app/lib/shared-drives/roles";

// The "Upload to" and "Create in" lists offer only drives that take files:
// a Viewer's drive is synced here too, but anything put in it is refused.
describe("takesFiles", () => {
  const roles = new Map<string, DriveRole>([
    ["client", "reader"],
    ["team", "writer"],
    ["ops", "manager"],
  ]);

  it("takes the account's own drives", () => {
    expect(takesFiles("default", roles)).toBe(true);
  });

  it("takes a drive shared as Editor or Manager", () => {
    expect(takesFiles("team", roles)).toBe(true);
    expect(takesFiles("ops", roles)).toBe(true);
  });

  it("leaves out a drive shared as Viewer", () => {
    expect(takesFiles("client", roles)).toBe(false);
  });
});
