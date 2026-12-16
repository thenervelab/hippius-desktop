"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { useAtom, useSetAtom } from "jotai";
import { toast } from "sonner";
import { HelpCircle, WifiOff } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useRouter } from "next/navigation";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";

import { FramedDialog } from "@/components/ui/FramedDialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui";
import {
  RecoveryCheck,
  activeRecoveryCheckAtom,
} from "@/app/lib/global-atoms/recoveryAtoms";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  PassphraseStrength,
  checkRecoveryState,
  markRecoverySkipped,
  recoverMnemonic,
  restoreWithMnemonic,
  sealAndUploadMnemonic,
  unlockWithLocalPassword,
} from "@/app/lib/utils/recovery";
import {
  PasswordField,
  MnemonicField,
  StrengthMeter,
  errMessage,
  seedWordsFor,
  type SeedWords,
  useLiveStrength,
  UNLOCK_PASSWORD_DOCS_URL,
} from "./_shared";
import { canSubmitPhraseRestore } from "./recoveryRotationLogic";
import { cn } from "@/lib/utils";

/** Shared primary-button styling so every branch matches the sibling
 *  recovery dialogs (`SetRecoveryPasswordDialog`, `ChangeRecoveryPasswordDialog`). */
const PRIMARY_BUTTON_CLASS = cn(
  "h-[42px] w-full rounded-[6px] border text-sm font-medium",
  "border-[#3167DD] bg-[#3167DD] text-white",
  "hover:bg-[#2454c4] hover:border-[#2454c4]",
  "dark:hover:bg-[#2a5ad0] dark:hover:border-[#2a5ad0]",
);

/**
 * Blocking recovery dialog shown after OAuth login when the backend
 * signals the account needs password setup (`signup`), password entry
 * (`unlock`, or `unlock_local` when only this computer holds the key), or a
 * network-retry (`unknown`). The `proceed` branch is
 * a fast-path that calls `mark_recovery_skipped` and auto-closes — the
 * user sees nothing.
 *
 * Consumes the `activeRecoveryCheckAtom` set by `RecoveryEventListener`
 * from the Rust `oauth_recovery_check_needed` event.
 *
 * All domain decisions live in Rust: passphrase scoring, gate state,
 * error mapping. This component only renders state and captures input.
 *
 * Each branch renders inside the shared `FramedDialog` (`preventClose`)
 * so it matches the rest of the app's dialog design while staying a
 * non-dismissable gate the user must resolve.
 */
const AccountRecoveryDialog: React.FC = () => {
  const [check, setCheck] = useAtom(activeRecoveryCheckAtom);
  if (!check) return null;

  return (
    <BranchRouter
      check={check}
      onDone={() => setCheck(null)}
      onRetry={async () => {
        const next = await checkRecoveryState();
        setCheck(next);
      }}
    />
  );
};

export default AccountRecoveryDialog;

// ---------------------------------------------------------------------------
// Branch router
// ---------------------------------------------------------------------------

const BranchRouter: React.FC<{
  check: RecoveryCheck;
  onDone: () => void;
  onRetry: () => Promise<void>;
}> = ({ check, onDone, onRetry }) => {
  switch (check.recommendedFlow) {
    case "signup":
      return <SignupBranch onDone={onDone} onFailed={onRetry} />;
    case "unlock":
      return <UnlockBranch onDone={onDone} />;
    case "unlock_local":
      return <LocalUnlockBranch onDone={onDone} />;
    case "proceed":
      return <ProceedBranch onDone={onDone} />;
    case "unknown":
      return <UnknownBranch onRetry={onRetry} />;
    default:
      return <UnknownBranch onRetry={onRetry} />;
  }
};

// ---------------------------------------------------------------------------
// Signup — first-time OAuth user sets a recovery password
// ---------------------------------------------------------------------------

/**
 * `onFailed` re-runs the Rust recovery check after a refused seal. Rust
 * refuses when an unlock password already exists for the account (set on
 * Hippius Console or another device since this dialog opened); the fresh
 * check then routes to the Unlock branch instead of leaving the user on a
 * "Create Password" form that can never succeed. Best-effort: a failed
 * re-check keeps this branch and the toast already told the user why.
 */
const SignupBranch: React.FC<{
  onDone: () => void;
  onFailed: () => Promise<void>;
}> = ({ onDone, onFailed }) => {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [strength, setStrength] = useState<PassphraseStrength | null>(null);
  const [submitting, setSubmitting] = useState(false);
  useLiveStrength(password, setStrength);

  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit =
    !submitting &&
    strength?.acceptableForSubmit === true &&
    !mismatch &&
    password === confirm;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await sealAndUploadMnemonic(password);
      toast.success("Unlock password set. Your account is now protected.");
      onDone();
    } catch (err) {
      toast.error(`Could not set unlock password: ${errMessage(err)}`);
      await onFailed().catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, password, onDone, onFailed]);

  return (
    <FramedDialog
      open
      onClose={() => {}}
      preventClose
      title="Protect Your Account"
      icon={<Icons.ShieldTick className="size-5 text-white" />}
      maxWidth="max-w-[680px]"
    >
      <p className="mb-5 text-center text-sm text-[#7D7D7D] dark:text-grey-dark-600">
        Set an unlock password to open your files on other computers and in
        Hippius Console.
      </p>

      <div className="flex flex-col gap-4">
        {/* Info box explaining why the password matters. */}
        <div className="flex flex-col gap-2 rounded-lg border border-primary-80 bg-primary-95 p-3 dark:border-primary-80/40 dark:bg-primary-50/10">
          <p className="text-xs text-primary-40 dark:text-grey-dark-600">
            Your files are encrypted with your recovery seed, not this password.
            The password opens your recovery seed on a new computer and in
            Hippius Console.
          </p>
          <button
            type="button"
            onClick={() => openUrl(UNLOCK_PASSWORD_DOCS_URL)}
            className="flex items-center gap-1.5 text-xs text-primary-50 hover:text-primary-40 transition-colors"
          >
            <HelpCircle className="size-3.5" />
            Learn how this works
          </button>
        </div>

        <PasswordField
          label="Create Unlock Password"
          value={password}
          onChange={setPassword}
          placeholder="Create a Strong Password"
        />
        <StrengthMeter strength={strength} />
        <PasswordField
          label="Confirm Password"
          placeholder="Confirm Your Password"
          value={confirm}
          onChange={setConfirm}
          errorMessage={mismatch ? "Passwords do not match." : undefined}
          onSubmit={handleSubmit}
        />

        <Button
          variant="primary"
          size="auto"
          onClick={handleSubmit}
          disabled={!canSubmit}
          loading={submitting}
          className={PRIMARY_BUTTON_CLASS}
        >
          {submitting ? "Saving..." : "Save Password"}
        </Button>
      </div>
    </FramedDialog>
  );
};

// ---------------------------------------------------------------------------
// Unlock — returning user on a fresh device enters their password
// ---------------------------------------------------------------------------

const LINK_BUTTON_CLASS =
  "flex items-center gap-1.5 text-xs text-primary-50 hover:text-primary-40 transition-colors";

const UnlockBranch: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [showPhraseRestore, setShowPhraseRestore] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const forgotId = useId();
  const setSyncRequiresReauth = useSetAtom(syncRequiresReauthAtom);
  const { authType } = useWalletAuth();
  const router = useRouter();

  // Mnemonic users reach this dialog via the mount-time self-heal when
  // their keychain is locked/empty but a server blob exists (they set an
  // unlock password in settings). Unlike OAuth users they hold a second,
  // fully independent recovery path (signing in again with their access
  // key), so the preventClose dialog must not be a dead end for them when
  // the unlock password is forgotten (PR #124 review).
  const canEscapeToSeedPhrase = authType === "mnemonic";
  const seedWords = seedWordsFor(authType);

  const handleSeedPhraseEscape = useCallback(() => {
    // `?reauth=1` keeps the login page from bouncing an authenticated
    // user home (audit R-13). Close the dialog first so it doesn't sit
    // over the login form.
    onDone();
    router.push("/login?reauth=1");
  }, [onDone, router]);

  const canSubmit = !submitting && password.length > 0;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await recoverMnemonic(password);
      // A successful unlock invalidates the reauth banner's premise —
      // the mnemonic is now cached and files decrypt again. Without
      // this, the banner raised by a mnemonic-labelled restore (the
      // pre-#102 mislabelled-row path) or by the OAuth banner's own
      // CTA would linger until the next restart. Clearing when the
      // banner isn't up is a no-op.
      setSyncRequiresReauth(false);
      toast.success("Account unlocked.");
      onDone();
    } catch (err) {
      // Rust words every refusal, the wrong password included
      // (`kind: "WrongUnlockPassword"`), so its message is shown as is.
      setError(errMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, password, onDone, setSyncRequiresReauth]);

  // After a refusal, keep what was typed and select it, so the next
  // attempt is typed straight over it.
  useEffect(() => {
    if (!error || submitting) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [error, submitting]);

  return (
    <FramedDialog
      open
      onClose={() => {}}
      preventClose
      title={showPhraseRestore ? "Restore Access" : "Unlock Your Account"}
      icon={
        showPhraseRestore ? (
          <Icons.Key className="size-5 text-white" />
        ) : (
          <Icons.LockClosed className="size-5 text-white" />
        )
      }
      maxWidth="max-w-[680px]"
    >
      {showPhraseRestore ? (
        <PhraseRestoreForm
          seedWords={seedWords}
          onDone={onDone}
          onBack={() => setShowPhraseRestore(false)}
        />
      ) : (
        <>
          <p className="mb-5 text-center text-sm text-[#7D7D7D] dark:text-grey-dark-600">
            Enter your unlock password to open your files on this computer.
          </p>

          <div className="flex flex-col gap-4">
            <PasswordField
              label="Unlock Password"
              value={password}
              onChange={(v) => {
                setPassword(v);
                setError(null);
              }}
              errorMessage={error ?? undefined}
              onSubmit={handleSubmit}
              placeholder="Enter your unlock password"
              autoComplete="current-password"
              inputRef={inputRef}
              autoFocus
              readOnly={submitting}
            />

            <button
              type="button"
              aria-expanded={showForgot}
              aria-controls={forgotId}
              className="self-start text-xs text-grey-50 underline hover:text-grey-30 dark:text-grey-dark-600 dark:hover:text-grey-dark-500"
              onClick={() => setShowForgot((v) => !v)}
            >
              Forgot your password?
            </button>
            {showForgot && (
              <div
                id={forgotId}
                className="flex flex-col gap-2 rounded-lg border border-primary-80 bg-primary-95 p-3 dark:border-primary-80/40 dark:bg-primary-50/10"
              >
                <p className="text-xs text-primary-40 dark:text-grey-dark-600">
                  {canEscapeToSeedPhrase
                    ? "We never see your unlock password, so we can't reset it. You can set a new one with your access key, or sign in with your access key instead."
                    : "We never see your unlock password, so we can't reset it. If you have your recovery seed, you can use it to set a new one."}
                </p>
                <button
                  type="button"
                  className={LINK_BUTTON_CLASS}
                  onClick={() => setShowPhraseRestore(true)}
                >
                  {canEscapeToSeedPhrase ? "Set a new password" : "Use your recovery seed"}
                </button>
                {canEscapeToSeedPhrase && (
                  <button
                    type="button"
                    onClick={handleSeedPhraseEscape}
                    className={LINK_BUTTON_CLASS}
                  >
                    Sign in with your access key
                  </button>
                )}
              </div>
            )}

            <Button
              variant="primary"
              size="auto"
              onClick={handleSubmit}
              disabled={!canSubmit}
              loading={submitting}
              className={PRIMARY_BUTTON_CLASS}
            >
              {submitting ? "Unlocking…" : "Unlock"}
            </Button>
          </div>
        </>
      )}
    </FramedDialog>
  );
};

// ---------------------------------------------------------------------------
// Unlock local — no copy on the server; open this computer's saved key
// ---------------------------------------------------------------------------

const LocalUnlockBranch: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  // A forgotten password leaves the recovery seed as the only way back in
  // (Rust proves it before anything is replaced), so the dialog keeps it.
  const [showPhraseRestore, setShowPhraseRestore] = useState(false);
  const forgotId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const setSyncRequiresReauth = useSetAtom(syncRequiresReauthAtom);
  const { polkadotAddress, authType } = useWalletAuth();
  const seedWords = seedWordsFor(authType);

  const canSubmit = !submitting && password.length > 0 && !!polkadotAddress;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit || !polkadotAddress) return;
    setSubmitting(true);
    setError(null);
    try {
      await unlockWithLocalPassword(polkadotAddress, password);
      setSyncRequiresReauth(false);
      toast.success("Account unlocked.");
      onDone();
    } catch (err) {
      // Rust words every refusal (wrong password, a key that isn't this
      // account's, nothing saved here), so its message is shown as is.
      setError(errMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, polkadotAddress, password, onDone, setSyncRequiresReauth]);

  // Cancel leaves sync waiting for this password. Raise the banner so its
  // button can bring this dialog back (Rust re-decides the flow).
  const handleCancel = useCallback(() => {
    setSyncRequiresReauth(true);
    onDone();
  }, [onDone, setSyncRequiresReauth]);

  useEffect(() => {
    if (!error || submitting) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [error, submitting]);

  return (
    <FramedDialog
      open
      onClose={() => {}}
      preventClose
      title={showPhraseRestore ? "Restore Access" : "Unlock Your Account"}
      icon={
        showPhraseRestore ? (
          <Icons.Key className="size-5 text-white" />
        ) : (
          <Icons.LockClosed className="size-5 text-white" />
        )
      }
      maxWidth="max-w-[680px]"
    >
      {showPhraseRestore ? (
        <PhraseRestoreForm
          seedWords={seedWords}
          onDone={onDone}
          onBack={() => setShowPhraseRestore(false)}
        />
      ) : (
        <>
          <p className="mb-5 text-center text-sm text-[#7D7D7D] dark:text-grey-dark-600">
            Enter the password you use to unlock Hippius on this computer.
          </p>
          <div className="flex flex-col gap-4">
            <PasswordField
              label="Password"
              value={password}
              onChange={(v) => {
                setPassword(v);
                setError(null);
              }}
              errorMessage={error ?? undefined}
              onSubmit={handleSubmit}
              placeholder="Enter your password"
              autoComplete="current-password"
              inputRef={inputRef}
              autoFocus
              readOnly={submitting}
            />
            <button
              type="button"
              aria-expanded={showForgot}
              aria-controls={forgotId}
              className="self-start text-xs text-grey-50 underline hover:text-grey-30 dark:text-grey-dark-600 dark:hover:text-grey-dark-500"
              onClick={() => setShowForgot((v) => !v)}
            >
              Forgot your password?
            </button>
            {showForgot && (
              <div
                id={forgotId}
                className="flex flex-col gap-2 rounded-lg border border-primary-80 bg-primary-95 p-3 dark:border-primary-80/40 dark:bg-primary-50/10"
              >
                <p className="text-xs text-primary-40 dark:text-grey-dark-600">
                  We never see this password, so we can&apos;t reset it. If you
                  have your recovery seed, you can use it to set a new one.
                </p>
                <button
                  type="button"
                  className={LINK_BUTTON_CLASS}
                  onClick={() => setShowPhraseRestore(true)}
                >
                  Use your recovery seed
                </button>
              </div>
            )}
            <Button
              variant="primary"
              size="auto"
              onClick={handleSubmit}
              disabled={!canSubmit}
              loading={submitting}
              className={PRIMARY_BUTTON_CLASS}
            >
              {submitting ? "Unlocking…" : "Unlock"}
            </Button>
            <button
              type="button"
              onClick={handleCancel}
              disabled={submitting}
              className="self-center text-sm font-medium text-primary-50 underline hover:no-underline dark:text-primary-brand-dark"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </FramedDialog>
  );
};

const PhraseRestoreForm: React.FC<{
  seedWords: SeedWords;
  onDone: () => void;
  onBack: () => void;
}> = ({ seedWords, onDone, onBack }) => {
  const [mnemonic, setMnemonic] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [strength, setStrength] = useState<PassphraseStrength | null>(null);
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const setSyncRequiresReauth = useSetAtom(syncRequiresReauthAtom);
  useLiveStrength(next, setStrength);

  const mismatch = confirm.length > 0 && confirm !== next;
  const canSubmit = canSubmitPhraseRestore({
    submitting,
    mnemonic,
    next,
    confirm,
    strength,
  });

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setPhraseError(null);
    try {
      const { alignPending } = await restoreWithMnemonic(mnemonic.trim(), next);
      setSyncRequiresReauth(false);
      if (alignPending) {
        toast.warning(
          "Account unlocked. The new password finishes applying to your synced folders the next time you open the app."
        );
      } else {
        toast.success("Account unlocked. Unlock password updated.");
      }
      onDone();
    } catch (err) {
      setPhraseError(errMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, mnemonic, next, onDone, setSyncRequiresReauth]);

  return (
    <>
      <p className="mb-5 text-center text-sm text-[#7D7D7D] dark:text-grey-dark-600">
        Enter your {seedWords.name} and choose a new unlock password.
      </p>
      <div className="flex flex-col gap-4">
        <MnemonicField
          label={seedWords.title}
          value={mnemonic}
          onChange={(v) => {
            setMnemonic(v);
            setPhraseError(null);
          }}
          errorMessage={phraseError ?? undefined}
          placeholder={seedWords.placeholder}
          disabled={submitting}
        />
        <PasswordField
          label="New Unlock Password"
          value={next}
          onChange={setNext}
          placeholder="Enter a Strong Password"
        />
        <StrengthMeter strength={strength} />
        <PasswordField
          label="Confirm Password"
          value={confirm}
          onChange={setConfirm}
          errorMessage={mismatch ? "Passwords do not match." : undefined}
          onSubmit={handleSubmit}
          placeholder="Confirm Your Password"
        />
        <Button
          variant="primary"
          size="auto"
          onClick={handleSubmit}
          disabled={!canSubmit}
          loading={submitting}
          className={PRIMARY_BUTTON_CLASS}
        >
          {submitting ? "Restoring..." : "Restore and Set Password"}
        </Button>
        <button
          type="button"
          onClick={onBack}
          disabled={submitting}
          className="self-center text-sm font-medium text-primary-50 underline hover:no-underline dark:text-primary-brand-dark"
        >
          Back to unlock password
        </button>
      </div>
    </>
  );
};

// ---------------------------------------------------------------------------
// Proceed — local mnemonic already present; skip silently
// ---------------------------------------------------------------------------

const ProceedBranch: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  useEffect(() => {
    void (async () => {
      try {
        await markRecoverySkipped();
      } catch (err) {
        // Backend default gate is `Skipped`, so a failure here is
        // cosmetic — sync is already unblocked. Log for triage; no
        // toast because the user was never shown this branch.
        console.warn("[AccountRecovery] mark_recovery_skipped failed:", err);
      }
      onDone();
    })();
  }, [onDone]);
  return null;
};

// ---------------------------------------------------------------------------
// Unknown — server probe failed, offer retry
// ---------------------------------------------------------------------------

const UnknownBranch: React.FC<{ onRetry: () => Promise<void> }> = ({
  onRetry,
}) => {
  const [retrying, setRetrying] = useState(false);
  const handleRetry = useCallback(async () => {
    setRetrying(true);
    try {
      await onRetry();
    } catch (err) {
      // The common offline case resolves to flow "unknown" without
      // throwing; a THROWN retry is an IPC-level failure and used to
      // surface only as an unhandled rejection with no user feedback.
      console.error("[AccountRecoveryDialog] recovery retry failed:", err);
      toast.error(
        "Couldn't reach the recovery service. Check your connection and try again."
      );
    } finally {
      setRetrying(false);
    }
  }, [onRetry]);

  return (
    <FramedDialog
      open
      onClose={() => {}}
      preventClose
      title="Check Your Connection"
      icon={<WifiOff className="size-5 text-white" />}
      maxWidth="max-w-[680px]"
    >
      <p className="mb-5 text-center text-sm text-[#7D7D7D] dark:text-grey-dark-600">
        We couldn&apos;t reach the recovery service. Make sure you&apos;re
        online and try again.
      </p>

      <Button
        variant="primary"
        size="auto"
        onClick={handleRetry}
        loading={retrying}
        className={PRIMARY_BUTTON_CLASS}
      >
        {retrying ? "Retrying..." : "Retry"}
      </Button>
    </FramedDialog>
  );
};
