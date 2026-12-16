import { describe, it, expect } from "vitest";
import {
  resolveUploadAction,
  UPLOAD_FILE_LABEL,
  UPLOAD_FOLDER_LABEL,
  SYNC_FOLDER_LABEL,
  type UploadActionGates,
} from "../uploadActions";

const gates = (over: Partial<UploadActionGates> = {}): UploadActionGates => ({
  hideUploads: false,
  isSyncPathEmpty: false,
  ...over,
});

describe("resolveUploadAction", () => {
  it("offers both actions on a normal drive", () => {
    expect(resolveUploadAction(gates())).toBe("enabled");
  });

  // A server-only view has no local folder to drop into, so an upload
  // would land somewhere else. Hidden beats disabled here: there is
  // nothing the user could do to make it work from this screen.
  it("hides the actions on a remote view", () => {
    expect(resolveUploadAction(gates({ hideUploads: true }))).toBe("hidden");
  });

  it("hides them when the active drive has no sync path", () => {
    expect(resolveUploadAction(gates({ isSyncPathEmpty: true }))).toBe("hidden");
  });

  it("treats hideUploads as the strongest gate", () => {
    // Whatever else is true, a view that cannot accept uploads offers none.
    expect(resolveUploadAction(gates({ isSyncPathEmpty: true, hideUploads: true }))).toBe("hidden");
  });
});

describe("upload action labels", () => {
  // Neither action creates anything — both send something that already
  // exists on disk. "New Folder" claimed a feature the app does not have.
  it("names both actions as uploads", () => {
    expect(UPLOAD_FILE_LABEL).toBe("Upload files");
    expect(UPLOAD_FOLDER_LABEL).toBe("Upload folder");
  });

  it("keeps sync-folder setup worded apart from the uploads", () => {
    expect(SYNC_FOLDER_LABEL).not.toContain("Upload");
    expect(SYNC_FOLDER_LABEL).not.toBe(UPLOAD_FOLDER_LABEL);
  });
});

// A Viewer on somebody else's drive may not add to it. Offering the button
// anyway moves the server's refusal to a sync error far from the click.
describe("a drive the viewer may only read", () => {
  it("hides the upload affordance outright", () => {
    expect(
      resolveUploadAction({
        hideUploads: false,
        isSyncPathEmpty: false,
        isReadOnlyDrive: true,
      }),
    ).toBe("hidden");
  });

  // Own drives are the overwhelming case and must be unaffected.
  it("leaves a writable drive alone", () => {
    expect(
      resolveUploadAction({
        hideUploads: false,
        isSyncPathEmpty: false,
        isReadOnlyDrive: false,
      }),
    ).toBe("enabled");
  });
});
