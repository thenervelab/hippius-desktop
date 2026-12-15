/**
 * Extract a human-readable message from a Tauri invoke error.
 *
 * Handles both bare strings (legacy) and structured { kind, message }
 * objects (AppError returned by Rust commands).
 */
export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e && typeof e === "object" && "message" in e) {
    return String((e as { message: unknown }).message);
  }
  return String(e);
}

/**
 * Is this invoke rejection the EXPECTED "no session yet" boot-gap failure?
 *
 * Account-scoped Rust commands authorize against the in-memory session, which
 * only `restore_session` populates. Callers that fire early (on mount, on a
 * pre-login interval, on `hippius_auth_ready`, during account transitions) can
 * reach Rust before that and get `AppError::Auth("No active account set")` /
 * `AppError::Auth("Requested account is not the active session account")` /
 * a `NotReady` kind — sometimes surfacing as a bare empty `{}` at the IPC
 * transport layer. These are transient and non-actionable: the call degrades
 * gracefully and the next post-hydration attempt succeeds. Logging them as
 * errors just spams the console / the Next.js dev "Issues" overlay with
 * non-failures. Use this to skip logging the expected case while still
 * surfacing genuine errors (DB, schema, real backend faults).
 *
 * A session the server refused is NOT this: Rust reports it as its own
 * `kind: "SessionRejected"`, so every `kind: "Auth"` stays quiet here.
 */
export function isExpectedNoSessionError(e: unknown): boolean {
  if (e == null) return true;
  if (typeof e === "object") {
    const kind = (e as { kind?: unknown }).kind;
    if (kind === "Auth" || kind === "NotReady") return true;
    if (Object.keys(e as object).length === 0) return true;
  }
  const msg = errorMessage(e).toLowerCase();
  return (
    msg.includes("no active account") ||
    msg.includes("not the active session") ||
    msg.includes("not ready") ||
    msg.includes("no wallet") ||
    msg.includes("no session")
  );
}

/**
 * Error kinds whose Rust `message` is written as user-facing copy
 * (`AppError::SessionRejected`, `AppError::KeychainUnavailable`,
 * `AppError::UntrustedPaymentLink`, `AppError::PaymentLinkMissing`,
 * `AppError::PlanRefused` in `src-tauri/src/error.rs`), so a screen
 * can show it as is. A kind added here must have a `#[error]` string that is
 * a full sentence for the user, not a technical description.
 */
const USER_COPY_KINDS: ReadonlySet<string> = new Set([
  "SessionRejected",
  "KeychainUnavailable",
  "UntrustedPaymentLink",
  "PaymentLinkMissing",
  "PlanRefused",
]);

/** Copy for any other failed load: no cause the user can act on. */
export const GENERIC_LOAD_FAILURE =
  "Couldn't load this right now. Try again later.";

/**
 * True when the error names something the user can act on (sign in again,
 * unlock the keychain, retry a refused or missing payment page) and its Rust `message`
 * says so. By `kind` only.
 */
export function hasUserFacingCopy(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const kind = (e as { kind?: unknown }).kind;
  return (
    typeof kind === "string" &&
    USER_COPY_KINDS.has(kind) &&
    errorMessage(e).trim() !== ""
  );
}

/**
 * Rust's own message when the error carries user-facing copy, else
 * `fallback` (the screen's generic sentence for its action). Chosen by the
 * structured `kind` only, never by message text, so a raw API or transport
 * error never reaches a toast.
 */
export function userFacingErrorOr(e: unknown, fallback: string): string {
  return hasUserFacingCopy(e) ? errorMessage(e).trim() : fallback;
}

/**
 * The sentence an indexer-backed screen shows under its "Couldn't load …"
 * heading. Chosen by the structured `kind` only, never by message text.
 */
export function loadFailureCopy(e: unknown): string {
  return userFacingErrorOr(e, GENERIC_LOAD_FAILURE);
}

/**
 * Should a failed query render an error state? A boot-gap no-session
 * rejection (e.g. "No active account set" mid account switch) is not a
 * failure: the screen keeps its neutral state and the next fetch succeeds.
 */
export function isLoadError(isError: boolean, e: unknown): boolean {
  return isError && !isExpectedNoSessionError(e);
}
