import { atom } from "jotai";

/** Matches the Rust `RecoveryFlow` enum — `snake_case` wire values. */
export type RecoveryFlow =
  | "signup"
  | "unlock"
  // No copy on the server, but this computer's saved key opens with the
  // user's password (`unlock_with_local_password`).
  | "unlock_local"
  | "proceed"
  | "unknown";

/** Matches the Rust `RecoveryCheck` struct (camelCase on the wire). */
export interface RecoveryCheck {
  hasServerBlob: boolean;
  hasLocalMnemonic: boolean;
  /**
   * Whether the local mnemonic could actually be opened. `Proceed` covers two
   * opposite states — healthy (local is authoritative, nothing to do) and
   * genuinely stuck (local unopenable, nothing on the server to unlock) — and
   * `hasLocalMnemonic` is true in both, so this is what separates them.
   */
  canDecryptLocal: boolean;
  updatedAt: string | null;
  recommendedFlow: RecoveryFlow;
}

/**
 * Active recovery check — non-null means the `AccountRecoveryDialog` is
 * mounted with this payload. `RecoveryEventListener` sets it when the
 * backend emits `oauth_recovery_check_needed` after OAuth; the dialog
 * clears it once the user has resolved their branch (or the Proceed
 * branch auto-clears).
 */
export const activeRecoveryCheckAtom = atom<RecoveryCheck | null>(null);
