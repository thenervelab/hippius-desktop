import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import {
  canShareFile,
  canShareFolder,
  isMemberDriveLabel,
  offersShareAction,
  offersWriteAction,
  driveFolderHash,
  folderShareRelativePath,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";

// A folder share is a live browsable link minted from server state, so local
// settlement no longer gates it — the only FE gate is the `folder_shares`
// server capability. The path resolver exists because a nested folder row's
// name is only its basename: handing that to the IPC would silently share a
// root-level folder of the same name.

const folder = (over: Partial<FormattedUserFile> = {}): FormattedUserFile =>
  ({
    name: "Photos",
    isFolder: true,
    isAssigned: true,
    source: "/Users/me/Drive/Photos",
    createdAt: 0,
    arionHash: "",
    arionCid: "",
    minerIds: [],
    lastChargedAt: 0,
    isErasureCoded: false,
    mainReqHash: "",
    ...over,
  }) as FormattedUserFile;

describe("canShareFolder", () => {
  it("allows any folder once the server capability is confirmed", () => {
    expect(canShareFolder(folder(), true)).toBe(true);
  });

  it("allows an unsettled or cloud-only folder — the mint is server-side", () => {
    // The zip era gated on local settlement (nothing on disk meant nothing to
    // pack); the browsable mint is one metadata POST against the server's own
    // state, so these rows are just as mintable.
    expect(canShareFolder(folder({ isAssigned: false }), true)).toBe(true);
    expect(canShareFolder(folder({ fileId: "abc", source: undefined }), true)).toBe(true);
    expect(canShareFolder(folder({ syncStatus: "pending" }), true)).toBe(true);
  });

  it("refuses every folder while the capability is absent", () => {
    expect(canShareFolder(folder(), false)).toBe(false);
  });

  it("refuses a file", () => {
    expect(canShareFolder(folder({ isFolder: false }), true)).toBe(false);
  });
});

describe("driveFolderHash", () => {
  it("matches the Rust folder_hash derivation byte-for-byte", async () => {
    // Pinned against `hcfs_client::drive::keys::folder_hash` (the first 16
    // hex chars of SHA-256 over the label) — the value the mint's drive-scoped
    // client sends as the share's `folderHash`. If this drifts, folder badges
    // silently stop matching listing rows.
    await expect(driveFolderHash("default")).resolves.toBe("37a8eec1ce19687d");
    await expect(driveFolderHash("Drive")).resolves.toBe("6312b4b9baf12770");
  });

  it("is deterministic and label-distinct", async () => {
    await expect(driveFolderHash("photos")).resolves.toBe(
      await driveFolderHash("photos"),
    );
    expect(await driveFolderHash("photos")).not.toBe(
      await driveFolderHash("documents"),
    );
  });
});

describe("folderShareRelativePath", () => {
  it("uses the name alone at the drive root", () => {
    expect(folderShareRelativePath(folder(), "")).toBe("Photos");
  });

  it("prefixes the containing folder for a nested row", () => {
    // The trap this function exists for: a nested folder row's name is only
    // the basename, so passing it straight to the IPC would target a
    // root-level "Photos" instead of "Trips/Photos".
    expect(
      folderShareRelativePath(folder({ parentRelativePath: "Trips" }), ""),
    ).toBe("Trips/Photos");
  });

  it("prefixes the table's subfolder path when the row carries no parent", () => {
    expect(folderShareRelativePath(folder(), "Trips/2024")).toBe(
      "Trips/2024/Photos",
    );
  });

  it("leaves an already-qualified name alone", () => {
    expect(
      folderShareRelativePath(folder({ actualFileName: "Trips/Photos" }), "Trips"),
    ).toBe("Trips/Photos");
  });

  it("strips stray leading and trailing slashes", () => {
    expect(folderShareRelativePath(folder({ name: "/Photos/" }), "/Trips/")).toBe(
      "Trips/Photos",
    );
  });

  it("does not collapse a subfolder named the same as its parent", () => {
    // `Trips/Trips` is common in practice (an archive that re-nests its own
    // directory, `src/src`, `test/test`). The `name === base` short-circuit
    // exists for an already-qualified path, but a folder row's name is a bare
    // basename — so without a qualification check this returns "Trips" and
    // shares the PARENT, a strict superset of what the user picked.
    expect(folderShareRelativePath(folder({ name: "Trips" }), "Trips")).toBe(
      "Trips/Trips",
    );
  });

  it("treats a null base as the drive root", () => {
    // `DriveContent` types its base as `currentSubfolderPath?: string | null`,
    // so the null reaches this function unconverted at the context-menu surface.
    expect(folderShareRelativePath(folder(), null)).toBe("Photos");
  });
});

describe("shareTargetFor", () => {
  it("takes a file's path verbatim from actualFileName", () => {
    // A file row already carries the full drive-relative path, so resolving it
    // against the base again would double the prefix.
    const file = folder({
      isFolder: false,
      name: "b.txt",
      actualFileName: "Trips/2024/b.txt",
    });

    expect(shareTargetFor(file, "Trips/2024").relativePath).toBe("Trips/2024/b.txt");
  });

  it("resolves a nested folder's path against the base", () => {
    expect(shareTargetFor(folder(), "Trips").relativePath).toBe("Trips/Photos");
  });

  it("carries the row through unchanged so the modal can render its name", () => {
    const row = folder();

    expect(shareTargetFor(row, "").file).toBe(row);
  });
});

describe("canShareFile", () => {
  const file = (over: Partial<FormattedUserFile> = {}): FormattedUserFile =>
    ({ name: "a.png", syncStatus: "synced", ...over }) as FormattedUserFile;

  it("shares a file synced on this device", () => {
    expect(canShareFile(file({ source: "/Users/a/drive/a.png" }))).toBe(true);
  });

  // The regression: the viewer required a local `source`, which no file in
  // a browsed drive has — so the share button was hidden on all of them,
  // even though Rust can fetch and re-encrypt them to mint a share.
  it("shares a file in a drive this device does not sync", () => {
    expect(canShareFile(file({ fileId: "abc123", label: "Camera Uploads" }))).toBe(true);
  });

  // Without an id there is nothing to fetch, and without a drive there is
  // nowhere to fetch it from.
  it("refuses a cloud-only row missing its id or its drive", () => {
    expect(canShareFile(file({ label: "Camera Uploads" }))).toBe(false);
    expect(canShareFile(file({ fileId: "abc123" }))).toBe(false);
  });

  it("refuses a row that has not finished uploading", () => {
    expect(
      canShareFile(file({ source: "/Users/a/drive/a.png", syncStatus: "pending" })),
    ).toBe(false);
  });

  // Folders mint a different kind of share, gated by `canShareFolder`.
  it("refuses a folder", () => {
    expect(canShareFile(file({ isFolder: true, source: "/Users/a/drive" }))).toBe(false);
  });
});

/**
 * Only a drive's OWNER can mint a folder link. The mint looks the folder up
 * under the authenticated bearer's own account, so a member's request finds
 * nothing — the refusal is the server's, and no client can route around it.
 * Offering the action anyway sent the user through the expiry picker to reach
 * "only the owner of a shared drive can share its folders as a link".
 */
describe("offersShareAction — folder shares on a drive shared with you", () => {
  const BROWSED = "shared:5DSQAMf3JVb3VyuXwqWUx3tj6aX6EX9f5p1UDJYh5TMdSK63~263bad4ad83e395a";

  it("does not offer a folder link on a drive being browsed, with no listing at all", () => {
    // The synthetic label says the drive is shared on its own, so there is no
    // window in which a drive that cannot mint still offers to.
    expect(offersShareAction(folder({ label: BROWSED }))).toBe(false);
  });

  it("does not offer a folder link on a shared drive synced here", () => {
    expect(offersShareAction(folder({ label: "team" }), new Set(["team"]))).toBe(false);
  });

  it("offers a folder link on this account's own drive", () => {
    expect(offersShareAction(folder({ label: "chains" }), new Set(["team"]))).toBe(true);
    expect(offersShareAction(folder({ label: "chains" }))).toBe(true);
  });

  it("still offers a FILE link on a shared drive", () => {
    // A file share uploads a re-encrypted copy to the sharer's own share
    // storage, which a member may do on any drive they can read.
    const file = folder({ isFolder: false, label: BROWSED });
    expect(offersShareAction(file)).toBe(true);
    expect(offersShareAction(folder({ isFolder: false, label: "team" }), new Set(["team"]))).toBe(true);
  });

  it("treats a row with no label as own — nothing says otherwise", () => {
    expect(offersShareAction(folder({ label: undefined }))).toBe(true);
  });
});

describe("isMemberDriveLabel", () => {
  it("reads a browsed shared drive off its label alone", () => {
    expect(isMemberDriveLabel("shared:5Owner~0123456789abcdef")).toBe(true);
  });

  it("does not mistake an ordinary label that merely starts with the word", () => {
    expect(isMemberDriveLabel("shared-photos")).toBe(false);
    expect(isMemberDriveLabel("shared")).toBe(false);
  });

  it("is false for an absent label", () => {
    expect(isMemberDriveLabel(undefined)).toBe(false);
    expect(isMemberDriveLabel(null)).toBe(false);
    expect(isMemberDriveLabel("")).toBe(false);
  });
});

/**
 * Three surfaces offer "Share via link" and each embeds the visibility
 * condition in its own JSX, so the gate being correct is not enough — a
 * surface that forgets it puts the action back in front of a member, and the
 * only symptom is a refusal several clicks later. The gate itself is unit
 * tested above; this pins that all three actually consult it.
 */
describe("every surface that offers Share via link consults the gate", () => {
  const SURFACES = [
    "app/components/page-sections/drive/files-table/useRowMenu.tsx",
    "app/components/page-sections/drive/card-view/index.tsx",
    "app/components/ui/context-menu/index.tsx",
  ];

  it.each(SURFACES)("%s gates the item on offersShareAction", (surface) => {
    const src = readFileSync(join(process.cwd(), surface), "utf8");
    expect(src).toMatch(/offersShareAction\(file, memberDriveLabels, \{\s*memberFolderShares,\s*writableMemberDriveLabels\b/);
    // The labels have to come from the listing, not from a local guess.
    expect(src).toContain("useMemberDriveLabels()");
    // And the member half from the role listing plus the server capability.
    expect(src).toContain("useWritableMemberDriveLabels()");
    expect(src).toContain("memberFolderSharesEnabledAtom");
  });
});

describe("offersShareAction: an Editor or Manager in someone else's drive (hcfs #458)", () => {
  const BROWSED = "shared:5DSQAMf3JVb3VyuXwqWUx3tj6aX6EX9f5p1UDJYh5TMdSK63~263bad4ad83e395a";
  const writable = new Set([BROWSED, "team"]);

  it("offers the folder link once the server takes owner_ss58 and the role can write", () => {
    const ctx = { memberFolderShares: true, writableMemberDriveLabels: writable };
    expect(offersShareAction(folder({ label: BROWSED }), undefined, ctx)).toBe(true);
    expect(offersShareAction(folder({ label: "team" }), new Set(["team"]), ctx)).toBe(true);
  });

  it("keeps it hidden on an older server", () => {
    expect(
      offersShareAction(folder({ label: BROWSED }), undefined, {
        memberFolderShares: false,
        writableMemberDriveLabels: writable,
      }),
    ).toBe(false);
  });

  it("keeps it hidden for a Viewer or a frozen drive (not in the writable set)", () => {
    expect(
      offersShareAction(folder({ label: "viewer-drive" }), new Set(["viewer-drive"]), {
        memberFolderShares: true,
        writableMemberDriveLabels: writable,
      }),
    ).toBe(false);
  });
});

describe("offersWriteAction", () => {
  const writable = new Set(["team", "grant:5O~h~61"]);

  it("always offers writes on this account's own drive", () => {
    expect(offersWriteAction(folder({ label: "mine" }), new Set(["team"]), writable)).toBe(true);
  });

  it("offers them in somebody else's drive only where the role can write", () => {
    expect(offersWriteAction(folder({ label: "team" }), new Set(["team", "viewer"]), writable)).toBe(true);
    expect(offersWriteAction(folder({ label: "viewer" }), new Set(["team", "viewer"]), writable)).toBe(false);
    expect(offersWriteAction(folder({ label: "grant:5O~h~61" }), undefined, writable)).toBe(true);
    expect(offersWriteAction(folder({ label: "grant:5O~h~62" }), undefined, writable)).toBe(false);
  });
});
