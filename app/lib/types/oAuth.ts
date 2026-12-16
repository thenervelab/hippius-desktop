/** The providers an account can sign in with in the browser. */
export type OAuthProvider = "google" | "github" | "apple";

/**
 * The signed-in session, whichever way the account signed in. One made from
 * an access key has the provider "mnemonic" and no email.
 */
export interface OAuthSession {
    token: string;
    userId: number;
    username: string;
    email?: string;
    substrateAddress?: string;
    provider?: OAuthProvider | "mnemonic";
    expiresAt: string;
    isNew?: boolean;
}
