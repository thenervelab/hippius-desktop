// The explicit "remove this account's share link keys from this computer".
// Rust signs out first (`logout_full`) and deletes only once that worked, so
// a rejection means nothing was removed and the session is still live. A
// resolved call means the account IS signed out; `keysRemoved: false` says
// the keys could not be deleted after that (they stay sealed here).

import { invoke } from "@tauri-apps/api/core";

/** Rust's `auth::logout::RemovedShareKeys`. */
export interface RemovedShareKeys {
  keysRemoved: boolean;
  /**
   * Keys saved by an older version (before keys had an owner) are still here
   * and the server couldn't be asked which are this account's.
   */
  olderKeysMayRemain: boolean;
}

/** Sign `accountId` out, then delete its saved share link keys on this computer. */
export function removeAccountShareKeysAndSignOut(accountId: string): Promise<RemovedShareKeys> {
  return invoke<RemovedShareKeys>("remove_account_share_keys_and_sign_out", { accountId });
}
