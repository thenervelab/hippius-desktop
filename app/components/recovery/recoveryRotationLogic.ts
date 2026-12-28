// Pure form/error logic for the recovery-password rotation dialog, extracted so
// the submit gate and the wrong-password classification can be unit-tested
// without rendering. All crypto/decryption rules stay in Rust; this is purely
// the client-side gate and error routing.

/** Confirm field set and disagreeing with the new password. */
export const isPasswordMismatch = (next: string, confirm: string): boolean =>
  confirm.length > 0 && confirm !== next;

/** New password equals the current one (a no-op rotation). */
export const isSameAsCurrent = (current: string, next: string): boolean =>
  next.length > 0 && next === current;

/** A new password may be saved: Rust's score accepts it and both fields agree. */
export function isNewPasswordReady(form: {
  next: string;
  confirm: string;
  strength: { acceptableForSubmit: boolean } | null | undefined;
}): boolean {
  return (
    form.next.length > 0 &&
    form.strength?.acceptableForSubmit === true &&
    form.next === form.confirm
  );
}

/**
 * How the password is changed: with the current one, without it on a computer
 * that can open the seed, or with the seed itself.
 */
export type ChangeMode = "rotate" | "reset" | "phrase";

/** What each way asks for besides a new password that is ready. */
export function canSubmitPasswordChange(form: {
  submitting: boolean;
  mode: ChangeMode;
  current: string;
  next: string;
  mnemonic: string;
  newPasswordReady: boolean;
}): boolean {
  if (form.submitting || !form.newPasswordReady) return false;
  switch (form.mode) {
    case "rotate":
      return form.current.length > 0 && !isSameAsCurrent(form.current, form.next);
    case "reset":
      return true;
    case "phrase":
      return form.mnemonic.trim().length > 0;
  }
}

export type RotationError = "wrong_password" | "mnemonic_missing" | "generic";

/**
 * Classify a recovery-command failure by the structured `{ kind, subkind }`
 * shape Rust serializes (`src-tauri/src/error.rs`), never by its wording:
 *
 * - `kind: "WrongUnlockPassword"`: the unlock password did not open the
 *   sealed recovery seed. The dialog keeps the field and asks again.
 * - `subkind: "RECOVERY_SEED_REQUIRED"`: Settings "forgot current
 *   password" on a device that cannot open the seed. The dialog switches to
 *   the form that asks for the recovery seed / access key.
 */
export const classifyRotationError = (err: unknown): RotationError => {
  if (typeof err !== "object" || err === null) return "generic";
  const { kind, subkind } = err as { kind?: unknown; subkind?: unknown };
  if (kind === "WrongUnlockPassword") return "wrong_password";
  if (kind === "NotReady" && subkind === "RECOVERY_SEED_REQUIRED") return "mnemonic_missing";
  return "generic";
};
