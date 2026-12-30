import { invoke } from "@tauri-apps/api/core";

/**
 * Whether the recovery seed was saved, as Rust keeps it
 * (`recovery_seed_backup.rs`). Only the date crosses the bridge, never the
 * seed. It is the person's own word, so it decides what Settings says and
 * nothing else.
 */
export interface RecoverySeedBackup {
  /** When the seed was last saved, in Unix milliseconds; `null` if never. */
  savedAt: number | null;
}

export async function getRecoverySeedBackup(accountId: string): Promise<RecoverySeedBackup> {
  return invoke<RecoverySeedBackup>("get_recovery_seed_backup", { accountId });
}

/** The person saved their seed: setup's tick box, or the backup dialog's last button. */
export async function markRecoverySeedSaved(accountId: string): Promise<RecoverySeedBackup> {
  return invoke<RecoverySeedBackup>("mark_recovery_seed_saved", { accountId });
}

/** "Dec 3, 2026" in the person's own locale, for "Saved on Dec 3, 2026". */
export function formatSavedOn(savedAt: number, locale?: string): string {
  return new Date(savedAt).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
