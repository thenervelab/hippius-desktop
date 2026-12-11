import { invoke } from "@tauri-apps/api/core";

/**
 * The OAuth callback's IPC surface. Rust decides whether a callback signs in
 * at once or needs the user to confirm the account first
 * (`auth/oauth.rs::complete_oauth_flow`); this file only carries the shapes.
 */

/** A persisted OAuth session, as `OAuthSessionResult` serialises. */
export interface OAuthSessionPayload {
  token: string;
  userId: number;
  username: string;
  email: string;
  substrateAddress: string;
  provider: string;
  expiresAt: string;
}

/** Who a callback would sign this computer in as. Carries no token. */
export interface OAuthAccountToConfirm {
  /** Email, else username, else empty (the address then names the account). */
  label: string;
  substrateAddress: string;
  provider: string;
}

export type OAuthCompletion =
  | { status: "signedIn"; session: OAuthSessionPayload }
  | { status: "confirmAccount"; account: OAuthAccountToConfirm };

/** The callback parameters Rust reads. Nothing else from the link is sent. */
export interface OAuthCallbackParams {
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

export function completeOAuthCallback(params: OAuthCallbackParams): Promise<OAuthCompletion> {
  return invoke<OAuthCompletion>("complete_oauth_flow", { params });
}

/**
 * The user's answer to "Sign in as …?". `confirm: true` resolves to the
 * session for the account they were shown, `false` to `null` (nothing saved).
 */
export function resolveOAuthSignIn(confirm: boolean, substrateAddress: string): Promise<OAuthSessionPayload | null> {
  return invoke<OAuthSessionPayload | null>("resolve_oauth_sign_in", { confirm, substrateAddress });
}
