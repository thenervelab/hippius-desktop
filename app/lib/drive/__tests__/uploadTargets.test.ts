import { describe, expect, it } from "vitest";

import { uploadTargetState } from "../uploadTargets";

// Whether the empty Overview offers Upload files or Sync a folder: only a
// definite "no drive anywhere" hides Upload.
const read = (count: number | undefined, failed = false) => ({ count, failed });
const base = { statusesLoaded: true, syncedHere: 0, own: read(0), shared: read(0) };

describe("uploadTargetState", () => {
  it("is some as soon as a drive synced here takes files", () => {
    expect(uploadTargetState({ ...base, syncedHere: 1, own: read(undefined), statusesLoaded: false })).toBe("some");
  });

  it("is some with a drive online or one shared with the account", () => {
    expect(uploadTargetState({ ...base, own: read(1) })).toBe("some");
    expect(uploadTargetState({ ...base, shared: read(2) })).toBe("some");
  });

  it("is none only when every list was read and is empty", () => {
    expect(uploadTargetState(base)).toBe("none");
    // The shared drives failing alone does not stand in for a drive.
    expect(uploadTargetState({ ...base, shared: read(undefined, true) })).toBe("none");
  });

  it("is unknown while anything that decides it is still loading", () => {
    expect(uploadTargetState({ ...base, statusesLoaded: false })).toBe("unknown");
    expect(uploadTargetState({ ...base, own: read(undefined) })).toBe("unknown");
    expect(uploadTargetState({ ...base, shared: read(undefined) })).toBe("unknown");
  });

  // An unreachable server must never read as a brand-new account.
  it("is unknown when the account's own drives could not be read", () => {
    expect(uploadTargetState({ ...base, own: read(undefined, true) })).toBe("unknown");
  });
});
