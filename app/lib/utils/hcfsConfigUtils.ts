import { invoke } from "@tauri-apps/api/core";
import { appStore } from "@/app/lib/store/jotaiStore";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  isMasterMnemonicUnrecoverable,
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
 * Toast copy for a failed `saveHcfsConfig`: Rust's own words when the key
 * is locked (the banner carries the unlock button), the generic line
 * otherwise.
 */
export function hcfsSetupFailureMessage(err: unknown): string {
  if (isMasterMnemonicUnrecoverable(err)) {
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
