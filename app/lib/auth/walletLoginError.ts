import { errorMessage } from "@/app/lib/utils/errorUtils";

/**
 * Start of the message Rust returns (`auth::service::verify_failure_message`)
 * when the API refuses a wallet that never proved its Substrate key: the one
 * login failure a retry does not fix, so the form shows it as is. Pinned to
 * the Rust text by `src-tauri/tests/auth_wiring_pins.rs`.
 */
export const WALLET_VERIFICATION_REQUIRED = "This wallet must be verified once";

/**
 * `kind` of the `AppError` Rust returns (`AppError::ChallengeRefused`) when it
 * declines to sign the server's sign-in challenge. Its message is the plain
 * user copy, shown as is so the form never blames the user's recovery phrase
 * for a server-side problem. Pinned to the Rust kind by
 * `src-tauri/tests/auth_wiring_pins.rs`.
 */
export const CHALLENGE_REFUSED_KIND = "ChallengeRefused";

const GENERIC = "Invalid access key. Please ensure you've entered a valid 12-word mnemonic phrase.";

function errorKind(error: unknown): unknown {
  return error && typeof error === "object" ? (error as { kind?: unknown }).kind : undefined;
}

/** What the access-key form shows for a failed `login_with_mnemonic`. */
export function walletLoginErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = errorMessage(error);
  if (errorKind(error) === CHALLENGE_REFUSED_KIND) return message;
  return message.startsWith(WALLET_VERIFICATION_REQUIRED) ? message : GENERIC;
}
