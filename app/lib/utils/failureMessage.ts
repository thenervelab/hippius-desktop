import type { FileFailureKind, FileFailureRecord } from "@/app/lib/types/fileFailure";

/**
 * Copy for a ciphertext this device's key cannot open.
 *
 * Must stay word-identical to Rust's `UNDECRYPTABLE_DISPLAY_REASON` — the
 * live-event path renders the Rust string and the persisted-row path renders
 * this one, and a user can see both at once. Pinned by
 * `src-tauri/tests/failure_copy_parity.rs`, not by this comment.
 */
export const UNDECRYPTABLE_MESSAGE =
  "Can't be decrypted on this device. Upload it again or remove it.";

/**
 * Copy for a refused row with no reason. Not expected (hcfs always explains a
 * refusal), but a row must never render blank. Promises no retry: a refusal
 * stands until the user changes something.
 *
 * Must stay word-identical to Rust's `REFUSED_FALLBACK_REASON`. Pinned by
 * `src-tauri/tests/failure_copy_parity.rs`.
 */
export const REFUSED_FALLBACK_MESSAGE =
  "Not synced. This file needs your attention before it can sync.";

/**
 * Copy for a recording-limit row with no reason. Not expected (Rust always
 * writes one), but a row must never render blank.
 *
 * Must stay word-identical to Rust's `RECORDING_LIMIT_FALLBACK_REASON`.
 * Pinned by `src-tauri/tests/failure_copy_parity.rs`.
 */
export const RECORDING_LIMIT_FALLBACK_MESSAGE =
  "This recording is over your plan's recording limit. Upgrade your plan to upload it.";

/**
 * HTTP 402 / storage-quota denial (not typed credits `insufficientBalance`).
 * Must stay word-identical to Rust's `QUOTA_DENIED_DISPLAY_REASON`.
 */
export const QUOTA_DENIED_MESSAGE =
  "Storage full. Upgrade your plan or free up space.";

/** Format a cents integer as a `$x.xx` string (loss-free; divide only here). */
function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * Human-readable reason for a persisted file-sync failure, derived from the
 * stable `kind` discriminant (never from parsing server text). This is the
 * presentation layer — the *decision* of which kind a failure is happens in
 * Rust; here we only phrase it.
 */
export function failureMessage(rec: FileFailureRecord): string {
  switch (rec.kind) {
    case "insufficientBalance": {
      // Rust always sends both amounts; an older row may lack them, and then
      // the first sentence stands on its own.
      if (rec.requiredCents == null) return "Not enough account balance.";
      const need = dollars(rec.requiredCents);
      const have = rec.balanceCents != null ? dollars(rec.balanceCents) : null;
      return have
        ? `Not enough account balance. Needs ${need}, you have ${have}.`
        : `Not enough account balance. Needs ${need}.`;
    }
    case "serverError":
      // Must read identically to Rust's
      // `FileFailureKindPayload::ServerError { status }::display_reason()`.
      if (rec.httpStatus === 429) {
        return "Too many uploads in progress. Retrying soon.";
      }
      if (rec.httpStatus === 402) {
        return QUOTA_DENIED_MESSAGE;
      }
      return rec.httpStatus != null
        ? `Server error (${rec.httpStatus}). Please try again.`
        : "Server error. Please try again.";
    case "network":
      // Must read identically to Rust's
      // `FileFailureKindPayload::Network::display_reason()`. Origin/edge
      // resets stringify like "no wifi" in reqwest — do not send the user
      // to their router.
      return "Couldn't reach the server. Retrying soon.";
    case "changedWhileUploading":
      // Self-resolving: the next cycle rescans and re-uploads. Deliberately
      // says nothing about encryption — the crypto is fine, the file moved.
      return "File changed while uploading. Retrying soon.";
    case "gone":
      // Must read identically to Rust's
      // `FileFailureKindPayload::Gone::display_reason()`. A local file that
      // left disk between plan and open — not a connection fault, not a
      // missing server object.
      return "The file was moved or deleted before it uploaded.";
    case "undecryptable":
      // Must read identically to Rust's `UNDECRYPTABLE_DISPLAY_REASON`.
      // Deliberately NOT "will retry": hcfs quarantines the file after two
      // failed attempts on the same revision and stops fetching it, so the
      // retry wording every other case uses would promise something that
      // never happens.
      return UNDECRYPTABLE_MESSAGE;
    case "refused":
      // Rust's copy for hcfs's typed refusal (`refusal_copy`), persisted as
      // the row's message: what happened and what to do (rename, make
      // readable, free up space). Rust's `display_reason` passes the same
      // text through, so both paths agree.
      return rec.message?.trim() || REFUSED_FALLBACK_MESSAGE;
    case "recordingLimit":
      // Rust's copy for the server's refusal (recordings used up, or one
      // too long for the plan), persisted as the row's message. Rust's
      // `display_reason` passes the same text through.
      return rec.message?.trim() || RECORDING_LIMIT_FALLBACK_MESSAGE;
    case "other":
    default: {
      // `other` carries display text; fall back to a generic line if absent or
      // for an unrecognised future kind. Pre-bump hcfs-client 429s land here
      // as the bare "Too many active upload sessions" sentence.
      const message = rec.message?.trim();
      if (message?.includes("Too many active upload sessions")) {
        return "Too many uploads in progress. Retrying soon.";
      }
      return message || "Sync failed. Please try again.";
    }
  }
}

/**
 * Whether retrying this failure can possibly help.
 *
 * Every other kind is either self-resolving or fixable by the user and worth
 * a retry button. `undecryptable` is neither: hcfs quarantines the file after
 * two failed attempts on the same remote revision and stops fetching it, and
 * `sp_retry_file` only clears the DESKTOP's record — it cannot reach that
 * quarantine. So a retry clears the badge, the next cycle skips the file
 * again, the re-emitted failure brings the badge straight back, and the user
 * is left clicking a button that flickers and never resolves.
 *
 * Releasing it needs a new remote revision (the owner re-uploading) or the
 * file being removed, which is what the copy tells the user to do. A genuine
 * "force retry" would need hcfs to expose clearing the quarantine; until it
 * does, offering the affordance is offering something that cannot work.
 */
export function isRetryableFailure(kind: FileFailureRecord["kind"]): boolean {
  // `refused` is the same shape for a different reason: hcfs reports a
  // refusal once per revision, so a retry would clear the row and the next
  // cycle would refuse the file again without saying so. Only the user's own
  // change (rename, unlock, free space) releases it.
  return kind !== "undecryptable" && kind !== "refused";
}

/**
 * Whether a Sync Issues dialog entry describes something a retry can fix.
 *
 * Decides by `kind` (Rust names it from hcfs's typed failure) whenever it is
 * known: a refusal's `error` is hcfs's own text and cannot be matched. Only an
 * entry with no kind falls back to the authored undecryptable copy, the one
 * non-retryable reason whose wording this app controls.
 */
export function isRetryableFailedFile(file: {
  kind?: FileFailureKind | null;
  error: string | null;
}): boolean {
  if (file.kind) return isRetryableFailure(file.kind);
  return file.error?.trim() !== UNDECRYPTABLE_MESSAGE;
}

/**
 * The action a failed Drive row offers for its saved failure.
 *
 * - `retry` for a kind a retry can fix, and for a row with no saved failure
 *   (a live failure from this cycle, not yet persisted).
 * - `dismiss` for a refusal: retrying cannot change hcfs's verdict, so the
 *   user can only acknowledge it (or fix the file, which clears it).
 * - `null` for an undecryptable file: neither works, and the copy says what
 *   does.
 */
export function failedRowAction(
  failure: Pick<FileFailureRecord, "kind"> | null | undefined,
): "retry" | "dismiss" | null {
  if (!failure || isRetryableFailure(failure.kind)) return "retry";
  return failure.kind === "refused" ? "dismiss" : null;
}
