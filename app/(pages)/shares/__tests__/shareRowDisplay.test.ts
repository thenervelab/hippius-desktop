import { describe, expect, it } from "vitest";
import type { FolderShareSummary, ShareSummary } from "@/app/lib/tauri/shares";
import {
  activeShareRowId,
  EXPIRED_FOLDER_EXPIRY_TOOLTIP,
  FOREIGN_FOLDER_EXPIRY_TOOLTIP,
  FOREIGN_FOLDER_REVOKE_TOOLTIP,
  folderShareRowPlan,
  folderScopeIsName,
  folderShareScope,
  mergeActiveShareRows,
  pickHistoryRowDisplay,
  withLinkActivity,
} from "../shareRowDisplay";

describe("pickHistoryRowDisplay", () => {
  it("returns the supplied filename when present", () => {
    expect(pickHistoryRowDisplay("report.pdf")).toEqual({
      text: "report.pdf",
      isPlaceholder: false,
    });
  });

  it("returns the console-origin placeholder when filename is null", () => {
    // History rows captured by the diff path on a device that never
    // had the keystore entry surface with `filename: null` — the same
    // marker the active-list helper handles via `shareUrl === null`.
    expect(pickHistoryRowDisplay(null)).toEqual({
      text: "Created from the console",
      isPlaceholder: true,
    });
  });

  it("returns a literal `<unknown>` filename verbatim", () => {
    // Defense in depth: an upstream wire change could surface the
    // marker string with a non-null filename column. Pin the
    // null-only branch so we don't silently start italicising it.
    expect(pickHistoryRowDisplay("<unknown>")).toEqual({
      text: "<unknown>",
      isPlaceholder: false,
    });
  });
});

// =============================================================================
// Merged active rows + folder-row action plan
// =============================================================================

const NOW = Date.parse("2026-08-24T12:00:00Z");

const fileRow = (over: Partial<ShareSummary> = {}): ShareSummary => ({
  shareToken: "file-tok",
  filename: "report.pdf",
  plaintextSize: 10,
  ciphertextSize: 12,
  mimeType: "application/pdf",
  createdAt: "2026-08-20T10:00:00Z",
  expiresAt: null,
  shareUrl: "https://drive.hippius.com/share/file-tok#k=K",
  isPrivate: false,
  folderLabel: "Drive",
  relativePath: "report.pdf",
  ...over,
});

const folderRow = (over: Partial<FolderShareSummary> = {}): FolderShareSummary => ({
  tokenHash: "ab".repeat(32),
  folderHash: "37a8eec1ce19687d",
  pathPrefix: "Trips/Photos",
  displayName: "Photos",
  createdAt: "2026-08-21T10:00:00Z",
  expiresAt: null,
  revokedAt: null,
  resolvable: true,
  shareToken: "folder-tok",
  shareUrl: "https://drive.hippius.com/shared-folder/folder-tok#k=K",
  isPrivate: false,
  source: "drive",
  linkFormat: "legacy",
  reshareOffered: false,
  ...over,
});

describe("mergeActiveShareRows", () => {
  it("interleaves both kinds newest-first by createdAt", () => {
    const rows = mergeActiveShareRows(
      [fileRow({ createdAt: "2026-08-20T10:00:00Z" })],
      [folderRow({ createdAt: "2026-08-21T10:00:00Z" })],
    );

    expect(rows.map((r) => r.kind)).toEqual(["folder", "file"]);
  });

  it("tolerates either listing being absent", () => {
    expect(mergeActiveShareRows(undefined, undefined)).toEqual([]);
    expect(mergeActiveShareRows([fileRow()], undefined)).toHaveLength(1);
    expect(mergeActiveShareRows(undefined, [folderRow()])).toHaveLength(1);
  });

  it("gives every row a kind-prefixed id, foreign folder rows included", () => {
    // A foreign folder row has no shareToken at all — its id must come from
    // the token hash so the table can still key it.
    const rows = mergeActiveShareRows(
      [fileRow()],
      [folderRow({ resolvable: false, shareToken: null, shareUrl: null })],
    );

    const ids = rows.map(activeShareRowId);
    expect(ids).toContain("file:file-tok");
    expect(ids).toContain(`folder:${"ab".repeat(32)}`);
  });
});

describe("folderShareScope", () => {
  it("renders the whole-drive idiom for a drive row with an empty prefix", () => {
    expect(folderShareScope(folderRow({ pathPrefix: "" }))).toEqual({ label: "Whole drive" });
  });

  it("passes a real prefix through", () => {
    expect(folderShareScope(folderRow({ pathPrefix: "Trips/Photos" }))).toEqual({
      label: "Trips/Photos",
    });
  });

  // An uploaded copy also has an empty prefix; "Whole drive" would claim the
  // user's whole drive is exposed. The description is the snapshot caveat.
  it("labels an uploaded copy as one and says later changes are not in it", () => {
    const scope = folderShareScope(
      folderRow({ source: "uploadedCopy", pathPrefix: "", folderHash: "" }),
    );

    expect(scope.label).toBe("Uploaded copy");
    expect(scope.description).toMatch(/later changes to the folder are not included/i);
  });

  // A drive row that names no drive folder must not claim the whole drive
  // either; it gets a neutral name.
  it("names a drive row without a folder hash neutrally", () => {
    expect(folderShareScope(folderRow({ folderHash: "", pathPrefix: "" }))).toEqual({
      label: "Folder link",
    });
  });
});

describe("folderShareRowPlan", () => {
  it("live resolvable row: copy, revoke, and change-expiry all available", () => {
    const plan = folderShareRowPlan(folderRow(), NOW);

    expect(plan.state).toBe("live");
    expect(plan.canCopy).toBe(true);
    expect(plan.copyTooltip).toBeUndefined();
    expect(plan.canRevoke).toBe(true);
    expect(plan.revokeTooltip).toBeUndefined();
    expect(plan.canChangeExpiry).toBe(true);
    expect(plan.expiryTooltip).toBeUndefined();
  });

  it("offers a reshare only where Rust does, on a live row this device can revoke", () => {
    expect(folderShareRowPlan(folderRow({ reshareOffered: true }), NOW).canReshare).toBe(true);
    expect(folderShareRowPlan(folderRow(), NOW).canReshare).toBe(false);

    // Rust decides on the listing it fetched; a row that has since died, or
    // whose token this device no longer holds, cannot be replaced from here.
    const revoked = folderRow({ reshareOffered: true, revokedAt: "2026-08-24T11:00:00Z" });
    expect(folderShareRowPlan(revoked, NOW).canReshare).toBe(false);
    const expired = folderRow({ reshareOffered: true, expiresAt: "2026-08-24T11:00:00Z" });
    expect(folderShareRowPlan(expired, NOW).canReshare).toBe(false);
    const foreign = folderRow({ reshareOffered: true, resolvable: false, shareToken: null, shareUrl: null });
    expect(folderShareRowPlan(foreign, NOW, true).canReshare).toBe(false);
  });

  // Copy, revoke and expiry are keyed by the token, its hash, or the owner
  // wrap; none of them depends on where the folder's contents came from.
  it("an uploaded copy is managed exactly like a drive link", () => {
    const copy = folderRow({ source: "uploadedCopy", folderHash: "", pathPrefix: "" });

    expect(folderShareRowPlan(copy, NOW)).toEqual(folderShareRowPlan(folderRow(), NOW));
    const foreign = { resolvable: false, shareToken: null, shareUrl: null, isPrivate: null };
    expect(folderShareRowPlan({ ...copy, ...foreign }, NOW, true)).toEqual(
      folderShareRowPlan(folderRow(foreign), NOW, true),
    );
  });

  it("foreign row on a server without the by-hash routes: view-only with the honest device tooltips", () => {
    // Without those routes, revoke and expiry are keyed by the plaintext
    // token, which only the minting device's keystore holds — so both are
    // disabled, with honest copy, rather than silently hidden.
    const plan = folderShareRowPlan(
      folderRow({ resolvable: false, shareToken: null, shareUrl: null, isPrivate: null }),
      NOW,
      false,
    );

    expect(plan.state).toBe("live");
    expect(plan.canCopy).toBe(false);
    expect(plan.copyTooltip).toMatch(/device that created it/i);
    expect(plan.canRevoke).toBe(false);
    expect(plan.revokeTooltip).toBe(FOREIGN_FOLDER_REVOKE_TOOLTIP);
    expect(plan.canChangeExpiry).toBe(false);
    expect(plan.expiryTooltip).toBe(FOREIGN_FOLDER_EXPIRY_TOOLTIP);
  });

  it("foreign row on a by-hash-capable server: manageable, but still not copyable", () => {
    // The routes are keyed by the `tokenHash` the listing returns, so a row
    // this device never minted can be turned off and re-expired. Copy is a
    // different matter on every server version: the link carries the share
    // key in its URL fragment and the server never has it, so no capability
    // can make a foreign row copyable.
    const plan = folderShareRowPlan(
      folderRow({ resolvable: false, shareToken: null, shareUrl: null, isPrivate: null }),
      NOW,
      true,
    );

    expect(plan.state).toBe("live");
    expect(plan.canCopy).toBe(false);
    expect(plan.copyTooltip).toMatch(/device that created it/i);
    expect(plan.canRevoke).toBe(true);
    expect(plan.revokeTooltip).toBeUndefined();
    expect(plan.canChangeExpiry).toBe(true);
    expect(plan.expiryTooltip).toBeUndefined();
  });

  it("the by-hash capability never resurrects a dead row", () => {
    // Revoked and expired states are the server's, not this device's, so the
    // capability must not widen them. A revoked share has nothing left to
    // revoke; an expired one cannot have its expiry changed.
    const revoked = folderShareRowPlan(
      folderRow({ resolvable: false, shareToken: null, shareUrl: null, revokedAt: "2026-08-22T10:00:00Z" }),
      NOW,
      true,
    );
    expect(revoked.canRevoke).toBe(false);
    expect(revoked.canChangeExpiry).toBe(false);

    const expired = folderShareRowPlan(
      folderRow({ resolvable: false, shareToken: null, shareUrl: null, expiresAt: "2026-08-20T10:00:00Z" }),
      NOW,
      true,
    );
    expect(expired.canChangeExpiry).toBe(false);
    // Revoking an expired-but-unreaped row is still meaningful: it stops the
    // link for good rather than waiting on the reaper.
    expect(expired.canRevoke).toBe(true);
  });

  it("revoked row: nothing left to copy or manage, even when resolvable", () => {
    const plan = folderShareRowPlan(
      folderRow({ revokedAt: "2026-08-22T10:00:00Z" }),
      NOW,
    );

    expect(plan.state).toBe("revoked");
    expect(plan.canCopy).toBe(false);
    expect(plan.copyTooltip).toMatch(/revoked/i);
    expect(plan.canRevoke).toBe(false);
    expect(plan.revokeTooltip).toBeUndefined();
    expect(plan.canChangeExpiry).toBe(false);
    expect(plan.expiryTooltip).toBeUndefined();
  });

  it("expired resolvable row: copy and expiry suppressed, revoke still available", () => {
    // Copy must not hand out a dead link even though this device can still
    // rebuild the URL, and the expiry presets are withheld too: the server's
    // PATCH 404s an expired row, so offering them could only end in an error
    // toast. Revoke stays — the backend collapses a beyond-saving row into
    // the idempotent 404 path.
    const plan = folderShareRowPlan(
      folderRow({ expiresAt: "2026-08-23T10:00:00Z" }),
      NOW,
    );

    expect(plan.state).toBe("expired");
    expect(plan.canCopy).toBe(false);
    expect(plan.copyTooltip).toMatch(/expired/i);
    expect(plan.canRevoke).toBe(true);
    expect(plan.revokeTooltip).toBeUndefined();
    expect(plan.canChangeExpiry).toBe(false);
    expect(plan.expiryTooltip).toBe(EXPIRED_FOLDER_EXPIRY_TOOLTIP);
  });

  it("revocation wins over expiry", () => {
    const plan = folderShareRowPlan(
      folderRow({
        revokedAt: "2026-08-22T10:00:00Z",
        expiresAt: "2026-08-23T10:00:00Z",
      }),
      NOW,
    );

    expect(plan.state).toBe("revoked");
  });
});

describe("withLinkActivity", () => {
  const file = { shareToken: "t1", filename: "a.pdf", createdAt: "2026-11-01T00:00:00Z" } as ShareSummary;
  const folder = { tokenHash: "h1", displayName: "Room", createdAt: "2026-11-02T00:00:00Z" } as FolderShareSummary;

  it("lays a file link's counts and switch and a folder link's switch onto their rows", () => {
    const rows = withLinkActivity(mergeActiveShareRows([file], [folder]), {
      files: [{ shareToken: "t1", insightsOn: true, counts: { views: 12, uniqueViewers: 7, comments: 3, newSinceSeen: true } }],
      folders: [{ tokenHash: "h1", insightsOn: false }],
    });
    expect(rows[0]).toMatchObject({ kind: "folder", insightsOn: false });
    expect(rows[1]).toMatchObject({ kind: "file", file: { views: 12, comments: 3, insightsOn: true, newSinceSeen: true } });
  });

  it("leaves rows the activity does not name, and a link with no counts, as they are", () => {
    const merged = mergeActiveShareRows([file], [folder]);
    expect(withLinkActivity(merged, undefined)).toBe(merged);
    const rows = withLinkActivity(merged, { files: [{ shareToken: "t1", insightsOn: null, counts: null }], folders: [] });
    expect(rows[1]).toEqual({ kind: "file", file });
    expect(rows[0]).toEqual(merged[0]);
  });
});

describe("folderScopeIsName", () => {
  it("is true only where the path says the name again", () => {
    expect(folderScopeIsName(folderRow({ displayName: "Projects", pathPrefix: "Projects" }))).toBe(true);
    expect(folderScopeIsName(folderRow({ displayName: "Photos", pathPrefix: "Trips/Photos" }))).toBe(false);
    expect(folderScopeIsName(folderRow({ displayName: "Whole team", pathPrefix: "" }))).toBe(false);
  });

  it("keeps saying that an uploaded copy is a copy, whatever it is called", () => {
    const copy = folderRow({ source: "uploadedCopy", displayName: "Uploaded copy", folderHash: "", pathPrefix: "" });
    expect(folderScopeIsName(copy)).toBe(false);
  });
});
