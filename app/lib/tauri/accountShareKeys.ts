// The explicit "remove this account's share link keys from this computer".
// Rust signs out first (`logout_full`) and deletes only once that worked, so
// a rejection means nothing was removed and the session is still live.

import { invoke } from "@tauri-apps/api/core";

/** Sign `accountId` out, then delete its saved share link keys on this computer. */
export function removeAccountShareKeysAndSignOut(accountId: string): Promise<void> {
  return invoke<void>("remove_account_share_keys_and_sign_out", { accountId });
}
