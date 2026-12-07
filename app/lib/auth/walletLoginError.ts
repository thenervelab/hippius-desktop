import { errorMessage } from "@/app/lib/utils/errorUtils";

/**
 * Start of the message Rust returns (`auth::service::verify_failure_message`)
 * when the API refuses a wallet that never proved its Substrate key: the one
 * login failure a retry does not fix, so the form shows it as is. Pinned to
 * the Rust text by `src-tauri/tests/auth_wiring_pins.rs`.
 */
export const WALLET_VERIFICATION_REQUIRED = "This wallet must be verified once";

/**
 * Plain-text message Rust returns (`auth::service::CHALLENGE_REFUSED_USER_MESSAGE`,
 * serialized inside `AppError::Auth` with an `"Authentication error: "` wire
 * prefix) when the server issues a challenge message the client refuses to sign.
 * Shown verbatim so the form never blames the user's recovery phrase for a bad
 * server challenge. Pinned to the Rust constant by
 * `src-tauri/tests/auth_wiring_pins.rs`.
 */
export const CHALLENGE_REFUSED_MESSAGE = "Sign-in couldn't be completed. Please try again later.";

const AUTH_ERROR_PREFIX = "Authentication error: ";
const GENERIC = "Invalid access key. Please ensure you've entered a valid 12-word mnemonic phrase.";

/** What the access-key form shows for a failed `login_with_mnemonic`. */
export function walletLoginErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = errorMessage(error);
  if (message === CHALLENGE_REFUSED_MESSAGE || message === `${AUTH_ERROR_PREFIX}${CHALLENGE_REFUSED_MESSAGE}`) {
    return CHALLENGE_REFUSED_MESSAGE;
  }
  return message.startsWith(WALLET_VERIFICATION_REQUIRED) ? message : GENERIC;
}
