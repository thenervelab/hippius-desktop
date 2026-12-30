import { describe, it, expect } from "vitest";
import {
  failedRowAction,
  failureMessage,
  isRetryableFailedFile,
  isRetryableFailure,
  RECORDING_LIMIT_FALLBACK_MESSAGE,
  UNDECRYPTABLE_MESSAGE,
} from "@/app/lib/utils/failureMessage";
import type { FileFailureRecord } from "@/app/lib/types/fileFailure";

const base: FileFailureRecord = {
  label: "drive",
  relativePath: "a/b.txt",
  fileName: "b.txt",
  kind: "network",
  message: null,
  httpStatus: null,
  balanceCents: null,
  requiredCents: null,
  failureCount: 1,
  lastFailedAt: 0,
};

describe("failureMessage", () => {
  it("phrases insufficientBalance with both amounts when present", () => {
    const msg = failureMessage({
      ...base,
      kind: "insufficientBalance",
      balanceCents: 12,
      requiredCents: 100,
    });
    expect(msg).toBe("Not enough account balance. Needs $1.00, you have $0.12.");
  });

  it("phrases insufficientBalance as one plain sentence when the amounts are missing", () => {
    const msg = failureMessage({ ...base, kind: "insufficientBalance" });
    expect(msg).toBe("Not enough account balance.");
    expect(msg.toLowerCase()).not.toContain("credits");
  });

  it("gives undecryptable its own copy and never promises a retry", () => {
    // The one kind that does NOT resolve itself: hcfs quarantines the file
    // after two failed attempts on the same revision and stops fetching it.
    // Telling the user to wait would be telling them to wait forever.
    const msg = failureMessage({ ...base, kind: "undecryptable" });
    expect(msg).toBe(
      "Can't be decrypted on this device. Upload it again or remove it."
    );
    expect(msg.toLowerCase()).not.toContain("retry");
    expect(msg.toLowerCase()).not.toContain("try again");
  });

  it("does not let an undecryptable row fall through to the generic line", () => {
    // Before the hcfs bump this variant did not exist, so it landed in the
    // `other`/default branch. `not.toBe` alone would also pass if the case
    // were deleted and `message` happened to be set, so the row carries the
    // generic text explicitly: only a real `undecryptable` case beats it.
    const msg = failureMessage({
      ...base,
      kind: "undecryptable",
      message: "Sync failed. Please try again.",
    });
    expect(msg).not.toBe("Sync failed. Please try again.");
  });

  it("includes the http status for serverError", () => {
    expect(failureMessage({ ...base, kind: "serverError", httpStatus: 500 })).toBe(
      "Server error (500). Please try again."
    );
  });

  it("phrases a 402 serverError as storage full, not try again", () => {
    // QuotaDenied / entitlement 402 — not typed insufficientBalance (credits).
    // Must read identically to Rust's QUOTA_DENIED_DISPLAY_REASON.
    const msg = failureMessage({ ...base, kind: "serverError", httpStatus: 402 });
    expect(msg).toBe("Storage full. Upgrade your plan or free up space.");
    expect(msg.toLowerCase()).not.toContain("try again");
    expect(msg).not.toContain("402");
  });

  it("phrases a session-limit 429 as self-resolving, not as too many devices", () => {
    const msg = failureMessage({ ...base, kind: "serverError", httpStatus: 429 });
    expect(msg).toBe("Too many uploads in progress. Retrying soon.");
    expect(msg.toLowerCase()).not.toContain("device");
  });

  it("rewrites a persisted bare session-limit Other row to the retry copy", () => {
    const msg = failureMessage({
      ...base,
      kind: "other",
      message: "Too many active upload sessions",
    });
    expect(msg).toBe("Too many uploads in progress. Retrying soon.");
  });

  it("phrases a network failure as self-resolving, not as the user's connection", () => {
    // Must read identically to Rust's
    // `FileFailureKindPayload::Network::display_reason()`.
    const msg = failureMessage({ ...base, kind: "network" });
    expect(msg).toBe("Couldn't reach the server. Retrying soon.");
    expect(msg.toLowerCase()).not.toContain("connection");
    expect(msg.toLowerCase()).not.toContain("http");
  });

  it("uses the message for `other`, with a generic fallback", () => {
    expect(failureMessage({ ...base, kind: "other", message: "boom" })).toBe("boom");
    expect(failureMessage({ ...base, kind: "other", message: "   " })).toBe(
      "Sync failed. Please try again."
    );
  });

  it("phrases a mid-upload change as self-resolving, not as a crypto fault", () => {
    // Must read identically to Rust's
    // `FileFailureKindPayload::ChangedWhileUploading::display_reason()` — the
    // drive-table badge and the sync widget describe the same failure from two
    // different data sources (persisted row vs live snapshot string).
    const msg = failureMessage({ ...base, kind: "changedWhileUploading" });
    expect(msg).toBe("File changed while uploading. Retrying soon.");
    expect(msg.toLowerCase()).not.toContain("encryption");
  });

  it("phrases a vanished local file as self-resolving, not as a connection fault", () => {
    // Must read identically to Rust's
    // `FileFailureKindPayload::Gone::display_reason()`.
    const msg = failureMessage({ ...base, kind: "gone" });
    expect(msg).toBe("The file was moved or deleted before it uploaded.");
    expect(msg.toLowerCase()).not.toContain("connection");
  });

  it("shows Rust's copy for a refused file as it was saved", () => {
    // Rust writes the refusal's copy from hcfs's typed refusal
    // (`refusal_copy`) and persists it as the row's `message`; hcfs's own
    // words stay in the logs.
    const reason =
      "“Beach.JPG” wasn't synced: another file here has the same name apart from capital " +
      "letters or accents. Rename one of them and both sync.";
    expect(failureMessage({ ...base, kind: "refused", message: reason })).toBe(reason);
  });

  it("gives a refused row without a reason non-retry copy, not the generic line", () => {
    const msg = failureMessage({ ...base, kind: "refused", message: "  " });
    expect(msg).toBe("Not synced. This file needs your attention before it can sync.");
    expect(msg.toLowerCase()).not.toContain("retry");
    expect(msg.toLowerCase()).not.toContain("try again");
  });

  it("shows Rust's copy for a recording the server refused, with an upgrade fallback", () => {
    const reason =
      "You've used your 25 free recordings, so this recording wasn't uploaded. " +
      "Upgrade your plan to record more, or delete an older recording.";
    expect(failureMessage({ ...base, kind: "recordingLimit", message: reason })).toBe(reason);
    // A blank row gets the upgrade copy, not the generic "Please try again".
    const msg = failureMessage({ ...base, kind: "recordingLimit", message: " " });
    expect(msg).toBe(RECORDING_LIMIT_FALLBACK_MESSAGE);
    expect(msg).toContain("Upgrade");
  });

  it("degrades an unknown future kind to the generic line", () => {
    expect(failureMessage({ ...base, kind: "somethingNew" })).toBe(
      "Sync failed. Please try again."
    );
  });
});

describe("isRetryableFailure", () => {
  it("offers no retry for a refusal or an undecryptable file", () => {
    // hcfs reports a refusal once per revision: a retry clears the row and
    // the next cycle refuses the file again in silence.
    expect(isRetryableFailure("refused")).toBe(false);
    expect(isRetryableFailure("undecryptable")).toBe(false);
  });

  it("offers retry for every kind a retry can fix", () => {
    for (const kind of ["network", "serverError", "insufficientBalance", "recordingLimit", "other"]) {
      expect(isRetryableFailure(kind)).toBe(true);
    }
  });
});

describe("failedRowAction", () => {
  it("offers Dismiss, not Retry, for a refusal", () => {
    expect(failedRowAction({ ...base, kind: "refused" })).toBe("dismiss");
  });

  it("offers nothing for an undecryptable file", () => {
    expect(failedRowAction({ ...base, kind: "undecryptable" })).toBeNull();
  });

  it("offers Retry for a retryable kind, and for a live failure with no saved row", () => {
    expect(failedRowAction({ ...base, kind: "network" })).toBe("retry");
    expect(failedRowAction(null)).toBe("retry");
  });
});

describe("isRetryableFailedFile", () => {
  it("decides by kind, so a refusal's own text is never read as retryable", () => {
    const refusal =
      "Hippius Drive couldn't read this file. Check that it isn't locked or open in another app; " +
      "it syncs once it can be read.";
    expect(isRetryableFailedFile({ kind: "refused", error: refusal })).toBe(false);
    expect(isRetryableFailedFile({ kind: "network", error: UNDECRYPTABLE_MESSAGE })).toBe(true);
  });

  it("falls back to the authored undecryptable copy when no kind is known", () => {
    expect(isRetryableFailedFile({ error: UNDECRYPTABLE_MESSAGE })).toBe(false);
    expect(isRetryableFailedFile({ kind: null, error: "Server error (500)." })).toBe(true);
  });
});
