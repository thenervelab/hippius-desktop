import { errorMessage } from "@/lib/utils/errorUtils";

/**
 * Shown when the rejection carries nothing we can put in front of a user.
 * Deliberately the only place this generic sentence still exists.
 */
export const OAUTH_CALLBACK_FALLBACK_MESSAGE =
  "Failed to complete authentication. Please try again.";

/**
 * Values `errorMessage` can hand back that are technically strings but say
 * nothing — an empty IPC rejection (`{}` at the transport layer, see
 * `isExpectedNoSessionError`) stringifies to `"[object Object]"`, and a
 * `null`/`undefined` rejection to its own name.
 */
const USELESS = new Set(["", "{}", "[object Object]", "undefined", "null"]);

/**
 * User-facing text for a failed OAuth callback.
 *
 * Rust words every cause (expired sign-in, refused by the provider, no account
 * address); this unwraps its message, and falls back to a general line only
 * when there is nothing to show.
 */
export function oauthCallbackErrorMessage(error: unknown): string {
  const message = errorMessage(error).trim();
  return USELESS.has(message) ? OAUTH_CALLBACK_FALLBACK_MESSAGE : message;
}
