import { invoke } from "@tauri-apps/api/core";
import { appStore } from "@/app/lib/store/jotaiStore";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  isMasterMnemonicUnrecoverable,
  isValidationError,
  tauriErrorDetail,
} from "@/app/lib/utils/dispatchTauriError";

export interface HcfsConfigResult {
  server_url: string;
  has_password: boolean;
}

export interface InitSyncResult {
  user_id: string;
  mnemonic: string | null;
  is_new_setup: boolean;
}

export const HCFS_SETUP_FAILED = "Sync setup failed. Please try again.";
export const HCFS_SETUP_LOCKED =
  "Your drive password wasn't saved because this computer is locked. Unlock it, then try again.";

/**
 * Save the drive password the user chose. Rust never stores it unencrypted:
 * when this computer holds the account's key but it is locked, the save is
 * refused with `NotReady(MasterMnemonicUnrecoverable)`. That raises the
 * reauth banner, whose button opens the right unlock flow, and rethrows so
 * the dialog can show `hcfsSetupFailureMessage`.
 */
export async function saveHcfsConfig(
  accountId: string,
  serverUrl: string,
  drivePassword: string
): Promise<void> {
  try {
    await invoke("save_hcfs_config", {
      accountId,
      serverUrl,
      drivePassword,
    });
  } catch (err) {
    if (isMasterMnemonicUnrecoverable(err)) {
      appStore.set(syncRequiresReauthAtom, true);
    }
    throw err;
  }
}

/**
 * Toast copy for a failed `saveHcfsConfig`. A locked key gets its own line
 * pointing at Unlock (the banner raised above carries the button): Rust's
 * message for that error kind is shared with sync, chat and migration and
 * says to sign in again, which is not the way forward for a save. A
 * `Validation` refusal is already worded by Rust for the user (a password
 * this computer's saved key does not open with) and is shown as is.
 */
export function hcfsSetupFailureMessage(err: unknown): string {
  if (isMasterMnemonicUnrecoverable(err)) {
    return HCFS_SETUP_LOCKED;
  }
  if (isValidationError(err)) {
    return tauriErrorDetail(err) || HCFS_SETUP_FAILED;
  }
  return HCFS_SETUP_FAILED;
}

export async function getHcfsConfig(
  accountId: string
): Promise<HcfsConfigResult> {
  return invoke<HcfsConfigResult>("get_hcfs_config", { accountId });
}




export async function initializeSync(
  accountId: string,
  label: string,
  existingMnemonic?: string
): Promise<InitSyncResult> {
  return invoke<InitSyncResult>("initialize_sync", {
    accountId,
    label,
    existingMnemonic: existingMnemonic ?? null,
  });
}
