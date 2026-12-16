import { describe, it, expect } from "vitest";
import {
  isPasswordMismatch,
  isSameAsCurrent,
  canSubmitPasswordChange,
  classifyRotationError,
  isNewPasswordReady,
} from "@/components/recovery/recoveryRotationLogic";

const ok = { acceptableForSubmit: true };

describe("isPasswordMismatch", () => {
  it("is false until confirm is typed", () => {
    expect(isPasswordMismatch("abc", "")).toBe(false);
  });
  it("is true when confirm disagrees", () => {
    expect(isPasswordMismatch("abc", "abd")).toBe(true);
  });
  it("is false when confirm matches", () => {
    expect(isPasswordMismatch("abc", "abc")).toBe(false);
  });
});

describe("isSameAsCurrent", () => {
  it("is false for an empty next", () => {
    expect(isSameAsCurrent("abc", "")).toBe(false);
  });
  it("is true when next equals current", () => {
    expect(isSameAsCurrent("abc", "abc")).toBe(true);
  });
});

describe("isNewPasswordReady", () => {
  const form = { next: "new-strong-pass", confirm: "new-strong-pass", strength: ok };

  it("accepts a strong password typed twice", () => {
    expect(isNewPasswordReady(form)).toBe(true);
  });

  it("rejects an empty or different second field, and no password at all", () => {
    expect(isNewPasswordReady({ ...form, confirm: "" })).toBe(false);
    expect(isNewPasswordReady({ ...form, confirm: "different" })).toBe(false);
    expect(isNewPasswordReady({ ...form, next: "", confirm: "" })).toBe(false);
  });

  it("waits for a score that accepts it", () => {
    expect(isNewPasswordReady({ ...form, strength: null })).toBe(false);
    expect(isNewPasswordReady({ ...form, strength: { acceptableForSubmit: false } })).toBe(false);
  });
});

describe("canSubmitPasswordChange", () => {
  const rotate = {
    submitting: false,
    mode: "rotate" as const,
    current: "old-pass",
    next: "new-strong-pass",
    mnemonic: "",
    newPasswordReady: true,
  };

  it("needs a new password that is ready, and one submit at a time, in every mode", () => {
    for (const mode of ["rotate", "reset", "phrase"] as const) {
      const form = { ...rotate, mode, mnemonic: "abandon about" };
      expect(canSubmitPasswordChange(form)).toBe(true);
      expect(canSubmitPasswordChange({ ...form, newPasswordReady: false })).toBe(false);
      expect(canSubmitPasswordChange({ ...form, submitting: true })).toBe(false);
    }
  });

  it("rotating needs the current password, and a different new one", () => {
    expect(canSubmitPasswordChange({ ...rotate, current: "" })).toBe(false);
    expect(canSubmitPasswordChange({ ...rotate, current: rotate.next })).toBe(false);
  });

  it("restoring needs the words", () => {
    expect(canSubmitPasswordChange({ ...rotate, mode: "phrase", mnemonic: "   " })).toBe(false);
  });
});

describe("classifyRotationError", () => {
  // Rust's `AppError` crosses IPC as `{ kind, subkind?, message }`. The
  // dialogs must route on the kind, so the sentence can be reworded freely.
  it("maps the WrongUnlockPassword kind to wrong_password, whatever the message says", () => {
    expect(
      classifyRotationError({ kind: "WrongUnlockPassword", message: "Wrong password. Try again." })
    ).toBe("wrong_password");
    expect(classifyRotationError({ kind: "WrongUnlockPassword", message: "anything" })).toBe(
      "wrong_password"
    );
  });

  it("does not treat the old wording as a wrong password without the kind", () => {
    expect(classifyRotationError({ kind: "Validation", message: "Wrong passphrase." })).toBe(
      "generic"
    );
    expect(classifyRotationError(new Error("Wrong password. Try again."))).toBe("generic");
    expect(classifyRotationError("Wrong password. Try again.")).toBe("generic");
  });

  it("maps NotReady RECOVERY_SEED_REQUIRED to mnemonic_missing", () => {
    expect(
      classifyRotationError({
        kind: "NotReady",
        subkind: "RECOVERY_SEED_REQUIRED",
        message: "Enter your recovery seed to set a new unlock password.",
      })
    ).toBe("mnemonic_missing");
    // The subkind alone, on another kind, is not the signal.
    expect(
      classifyRotationError({ kind: "Validation", subkind: "RECOVERY_SEED_REQUIRED", message: "" })
    ).toBe("generic");
  });

  it("maps anything else to generic", () => {
    expect(classifyRotationError({ kind: "Hcfs", message: "Network timeout" })).toBe("generic");
    expect(classifyRotationError(null)).toBe("generic");
    expect(classifyRotationError(undefined)).toBe("generic");
  });
});
