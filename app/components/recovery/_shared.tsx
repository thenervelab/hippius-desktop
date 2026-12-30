"use client";

import React, { useCallback, useEffect, useId, useState } from "react";

import { Input, Icons } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import {
  inputFieldCompactControlClassName,
  inputFieldCompactShellClassName,
} from "@/components/ui/input";
import {
  PassphraseStrength,
  validateRecoveryPassword,
} from "@/app/lib/utils/recovery";
import { cn } from "@/lib/utils";
import { useMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";
import { isNewPasswordReady, isPasswordMismatch } from "./recoveryRotationLogic";

/** Documentation URL explaining unlock-password and encryption flow. */
export const UNLOCK_PASSWORD_DOCS_URL =
  "https://docs.hippius.com/use/desktop/drive#unlock-password";

/**
 * Shared recovery-dialog UI primitives. Used across the
 * `AccountRecoveryDialog.tsx` branches (signup / unlock) and
 * `ChangeRecoveryPasswordDialog` so every recovery form stays visually
 * and behaviourally identical — same password fields, mnemonic field,
 * strength meters, and debounce.
 */

/**
 * What the 12 words are called for this account. Accounts that sign in with
 * Google or another provider back them up as their **recovery seed**;
 * accounts that sign in with the words call them their **access key**.
 */
export interface SeedWords {
  /** Mid-sentence name: "recovery seed" / "access key". */
  name: string;
  /** Field label: "Recovery seed" / "Access key". */
  title: string;
  placeholder: string;
}

export function seedWordsFor(authType: "mnemonic" | "oauth" | null | undefined): SeedWords {
  return authType === "mnemonic"
    ? {
        name: "access key",
        title: "Access key",
        placeholder: "Enter or paste your 12-word access key",
      }
    : {
        name: "recovery seed",
        title: "Recovery seed",
        placeholder: "Enter or paste your 12-word recovery seed",
      };
}

const FIELD_LABEL_CLASS = "text-body-04 text-drive-text-muted";
const FIELD_NOTE_CLASS = "text-body-04 text-drive-text-muted";
const FIELD_ERROR_CLASS = "text-body-04 text-drive-danger";

/** A quiet text link in a recovery dialog ("Learn how this works"). */
export const RECOVERY_LINK_CLASS =
  "self-start rounded text-left text-body-04 text-drive-accent-link underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:pointer-events-none disabled:opacity-50";

/** The one note a recovery dialog carries, in a pale accent box. */
export const RecoveryNote: React.FC<{
  id?: string;
  children: React.ReactNode;
  /** Links under the text. */
  action?: React.ReactNode;
}> = ({ id, children, action }) => (
  <div
    id={id}
    className="flex gap-2 rounded-lg border border-drive-accent/25 bg-drive-accent/[0.08] px-3 py-2.5"
  >
    <Icons.InfoCircle aria-hidden="true" className="mt-px size-4 shrink-0 text-drive-accent-link" />
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-body-04 text-drive-text">{children}</p>
      {action}
    </div>
  </div>
);

export const PasswordField: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  errorMessage?: string;
  /** When provided, Enter key triggers submit. */
  onSubmit?: () => void;
  autoComplete?: "current-password" | "new-password";
  placeholder?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  autoFocus?: boolean;
  /** Keeps the value and focus while a submit is being checked. */
  readOnly?: boolean;
}> = ({
  label,
  value,
  onChange,
  errorMessage,
  onSubmit,
  autoComplete = "new-password",
  placeholder,
  inputRef,
  autoFocus,
  readOnly,
}) => {
  const [visible, setVisible] = useState(false);
  // A shown password stays out of screenshots and screen sharing.
  useMainWindowCaptureProtection(visible);
  const [capsLock, setCapsLock] = useState(false);
  const id = useId();
  const errorId = `${id}-error`;
  const capsId = `${id}-caps`;
  const describedBy =
    [errorMessage ? errorId : null, capsLock ? capsId : null]
      .filter(Boolean)
      .join(" ") || undefined;
  // `getModifierState` reports Caps Lock on any key event, so the note
  // follows the key as it is toggled while typing.
  const trackCapsLock = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLock(e.getModifierState?.("CapsLock") ?? false);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={FIELD_LABEL_CLASS}>
        {label}
      </label>
      <Input
        id={id}
        ref={inputRef}
        fieldSize="gate"
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-invalid={Boolean(errorMessage)}
        aria-describedby={describedBy}
        autoFocus={autoFocus}
        readOnly={readOnly}
        onKeyDown={(e) => {
          trackCapsLock(e);
          if (e.key === "Enter" && onSubmit) {
            e.preventDefault();
            onSubmit();
          }
        }}
        onKeyUp={trackCapsLock}
        onBlur={() => setCapsLock(false)}
        autoComplete={autoComplete}
        autoCapitalize="off"
        spellCheck={false}
        endAdornment={
          <IconButton
            label={visible ? "Hide password" : "Show password"}
            size="xs"
            onClick={(e) => {
              e.preventDefault();
              setVisible((v) => !v);
            }}
          >
            {visible ? (
              <Icons.EyeOff aria-hidden="true" />
            ) : (
              <Icons.Eye aria-hidden="true" />
            )}
          </IconButton>
        }
      />
      {capsLock && (
        <span id={capsId} className={FIELD_NOTE_CLASS}>
          Caps Lock is on.
        </span>
      )}
      {errorMessage && (
        <span id={errorId} role="alert" className={FIELD_ERROR_CLASS}>
          {errorMessage}
        </span>
      )}
    </div>
  );
};

/**
 * Multi-line mnemonic entry in the same field shell as PasswordField, which
 * sits next to it in the recovery dialogs.
 */
export const MnemonicField: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  errorMessage?: string;
  placeholder?: string;
  disabled?: boolean;
}> = ({ label, value, onChange, errorMessage, placeholder, disabled }) => {
  const isInvalid = Boolean(errorMessage);
  const id = useId();
  const errorId = `${id}-error`;
  // The phrase is typed in clear text, so the window stays out of
  // screenshots and screen sharing while the field holds any of it.
  useMainWindowCaptureProtection(value.length > 0);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={FIELD_LABEL_CLASS}>
        {label}
      </label>
      <div
        className={cn(
          inputFieldCompactShellClassName,
          "h-auto items-start py-2.5",
          disabled && "cursor-not-allowed opacity-60",
          isInvalid && "border-drive-danger focus-within:border-drive-danger",
        )}
      >
        <textarea
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={3}
          disabled={disabled}
          aria-invalid={isInvalid}
          aria-describedby={isInvalid ? errorId : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          className={cn(
            inputFieldCompactControlClassName,
            "h-auto min-h-[60px] resize-none",
          )}
        />
      </div>
      {errorMessage && (
        <span id={errorId} role="alert" className={FIELD_ERROR_CLASS}>
          {errorMessage}
        </span>
      )}
    </div>
  );
};

const VERDICT_BARS: Record<string, string> = {
  too_short: "bg-drive-text-subtle",
  weak: "bg-drive-danger",
  ok: "bg-drive-warning",
  strong: "bg-drive-success",
};

/**
 * How many of the meter's four segments each verdict fills. One segment
 * per verdict, so the bar shows how far the password is from Strong in
 * steps the user can count, instead of a nearly full bar at 49 bits that
 * reads as done while the button stays disabled.
 */
export const METER_SEGMENTS = 4;
const VERDICT_SEGMENTS: Record<string, number> = {
  too_short: 1,
  weak: 2,
  ok: 3,
  strong: 4,
};

/**
 * Meter, label and the one Rust-owned hint for the password being typed.
 * The hint says that only Strong lets the user continue, so a disabled
 * button is never a mystery. No bits count is shown: the number meant
 * nothing to most people and, rounded, looked like it met the rule when
 * it did not. The wrapper and the hint stay mounted even with nothing to
 * show, so screen readers announce each new hint; both are taken out of
 * the layout flow while empty so the form keeps its spacing. The bar is
 * aria-hidden: the label and the live hint already say the same thing.
 */
export const StrengthMeter: React.FC<{ strength: PassphraseStrength | null }> = ({ strength }) => {
  const bar = strength ? VERDICT_BARS[strength.verdict] ?? "bg-drive-text-subtle" : "";
  const filled = strength ? VERDICT_SEGMENTS[strength.verdict] ?? 1 : 0;
  const hint = strength?.hints[0] ?? "";
  return (
    <div className={strength ? "flex flex-col gap-1" : "absolute"}>
      {strength && (
        <>
          <div aria-hidden="true" data-testid="strength-meter-bar" className="flex w-full gap-1">
            {Array.from({ length: METER_SEGMENTS }, (_, i) => (
              <div
                key={i}
                data-filled={i < filled ? "true" : "false"}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors",
                  i < filled ? bar : "bg-drive-border",
                )}
              />
            ))}
          </div>
          <span className="text-body-04 text-drive-text">{strength.label}</span>
        </>
      )}
      <p
        role="status"
        aria-live="polite"
        className={hint ? FIELD_NOTE_CLASS : "sr-only"}
      >
        {hint}
      </p>
    </div>
  );
};

/**
 * Debounced live passphrase strength fetcher. Every score call goes
 * through the Rust IPC so scoring rules never diverge between backend
 * and frontend.
 */
export function useLiveStrength(password: string, setStrength: (s: PassphraseStrength | null) => void) {
  useEffect(() => {
    if (password.length === 0) {
      setStrength(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      validateRecoveryPassword(password)
        .then((s) => { if (!cancelled) setStrength(s); })
        .catch(() => { if (!cancelled) setStrength(null); });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [password, setStrength]);
}

/**
 * A new unlock password being chosen: typed twice, with Rust's score of it.
 * `ready` is when it may be saved.
 */
export function useNewPassword() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [strength, setStrength] = useState<PassphraseStrength | null>(null);
  useLiveStrength(password, setStrength);

  const reset = useCallback(() => {
    setPassword("");
    setConfirm("");
    setStrength(null);
  }, []);

  return {
    password,
    confirm,
    strength,
    ready: isNewPasswordReady({ next: password, confirm, strength }),
    setPassword,
    setConfirm,
    reset,
  };
}

/** The two fields and the meter for {@link useNewPassword}. */
export const NewPasswordFields: React.FC<{
  value: ReturnType<typeof useNewPassword>;
  label: string;
  placeholder: string;
  confirmLabel?: string;
  /** What is wrong with the password itself, besides its strength. */
  errorMessage?: string;
  /** Enter in the second field. */
  onSubmit: () => void;
  /** Keeps both values while a submit is being checked. */
  readOnly?: boolean;
}> = ({ value, label, placeholder, confirmLabel = "Confirm password", errorMessage, onSubmit, readOnly }) => (
  <>
    <PasswordField
      label={label}
      value={value.password}
      onChange={value.setPassword}
      errorMessage={errorMessage}
      placeholder={placeholder}
      readOnly={readOnly}
    />
    <StrengthMeter strength={value.strength} />
    <PasswordField
      label={confirmLabel}
      value={value.confirm}
      onChange={value.setConfirm}
      errorMessage={
        isPasswordMismatch(value.password, value.confirm) ? "Passwords do not match." : undefined
      }
      onSubmit={onSubmit}
      placeholder="Confirm your password"
      readOnly={readOnly}
    />
  </>
);
