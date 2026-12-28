import { invoke } from "@tauri-apps/api/core";

const PROCESSED_LINK_KEY = "last_processed_deep_link";
const PROCESSED_LINK_TIME_KEY = "last_processed_deep_link_time";

/** What Rust makes of a deep link (`parse_oauth_deep_link`). */
export interface ParsedDeepLink {
  isCallback: boolean;
  /** The in-app route to open. It carries the sign-in code: never log it. */
  callbackPath: string | null;
  /** An opaque hash of the link, safe to store. */
  dedupKey: string | null;
}

export function parseOAuthDeepLink(url: string): Promise<ParsedDeepLink> {
  return invoke<ParsedDeepLink>("parse_oauth_deep_link", { url });
}

/**
 * How long a processed-callback marker stays authoritative.
 *
 * Long enough for every redelivery of the SAME link (macOS sends the
 * launching link again on each activation, and a remount asks for it again)
 * and past the server's 5-minute sign-in window, so a duplicate skipped within
 * it could never have completed. Past it the link counts as new, so opening
 * the app from the browser again after a failed attempt tries again.
 */
export const DEEP_LINK_DEDUP_TTL_MS = 10 * 60 * 1000;

/**
 * Decide whether an inbound OAuth deep link was already routed.
 *
 * The marker is Rust's `dedupKey`, never the link itself, which can carry
 * credentials. The comparison with the raw link is for a marker written by an
 * older build, so the first launch after an update still recognizes it.
 *
 * `storedAtMs` is the marker's write time; a marker older than
 * [`DEEP_LINK_DEDUP_TTL_MS`] (or with no recorded time) no longer
 * suppresses anything.
 */
export function isDeepLinkAlreadyProcessed(
  stored: string | null,
  storedAtMs: number | null,
  nowMs: number,
  url: string,
  dedupKey: string | null,
): boolean {
  if (!stored) return false;
  if (
    storedAtMs === null ||
    Number.isNaN(storedAtMs) ||
    nowMs - storedAtMs > DEEP_LINK_DEDUP_TTL_MS
  ) {
    return false;
  }
  if (dedupKey !== null && stored === dedupKey) return true;
  return stored === url;
}

/** {@link isDeepLinkAlreadyProcessed} against the marker this computer holds. */
export function wasDeepLinkProcessed(url: string, dedupKey: string | null): boolean {
  const storedAt = localStorage.getItem(PROCESSED_LINK_TIME_KEY);
  return isDeepLinkAlreadyProcessed(
    localStorage.getItem(PROCESSED_LINK_KEY),
    storedAt === null ? null : Number(storedAt),
    Date.now(),
    url,
    dedupKey,
  );
}

/** Remember that this link is being handled, before opening its route. */
export function rememberProcessedDeepLink(dedupKey: string | null): void {
  if (dedupKey) localStorage.setItem(PROCESSED_LINK_KEY, dedupKey);
  localStorage.setItem(PROCESSED_LINK_TIME_KEY, Date.now().toString());
}
