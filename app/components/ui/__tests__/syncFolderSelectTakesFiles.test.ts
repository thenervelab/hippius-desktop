import { describe, expect, it } from "vitest";

import { sharedUploadTargets, takesFiles } from "../SyncFolderSelect";
import type { DriveRole } from "@/app/lib/shared-drives/roles";
import type { MoveDestination } from "@/app/lib/drive-move/driveMoves";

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

// Upload to also offers the drives shared with the account that it can add
// to but does not sync here, as the old drop picker did. Rust lists them for
// Move to and leaves out a Viewer's drive and a frozen one.
describe("sharedUploadTargets", () => {
  const drive = (over: Partial<MoveDestination>): MoveDestination => ({
    label: "default",
    name: "Hippius",
    remote: false,
    syncPath: "/Users/me/Hippius",
    shared: false,
    ...over,
  });

  it("offers a shared drive not synced here, by its owner-naming label and its name", () => {
    expect(
      sharedUploadTargets([
        drive({}),
        drive({ label: "Archive", name: "Archive", remote: true, syncPath: null }),
        drive({ label: "shared:5Ann~feedface", name: "Brand assets", remote: true, syncPath: null, shared: true }),
      ]),
    ).toEqual([{ label: "shared:5Ann~feedface", name: "Brand assets" }]);
  });

  it("leaves out a shared drive synced here: it is listed as on this computer", () => {
    expect(
      sharedUploadTargets([drive({ label: "brand", name: "Brand assets", shared: true, syncPath: "/Users/me/Brand" })]),
    ).toEqual([]);
  });

  it("never offers a shared drive whose label does not name its owner", () => {
    expect(sharedUploadTargets([drive({ label: "Brand assets", remote: true, syncPath: null, shared: true })])).toEqual(
      [],
    );
  });
});
