"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { useAtom, useSetAtom } from "jotai";
import { toast } from "sonner";
import { WifiOff } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useRouter } from "next/navigation";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui";
import {
  RecoveryCheck,
  activeRecoveryCheckAtom,
} from "@/app/lib/global-atoms/recoveryAtoms";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { focusDialogCard } from "@/app/lib/utils/focus-dialog-card";
import {
  checkRecoveryState,
  markRecoverySkipped,
  recoverMnemonic,
  restoreWithMnemonic,
  sealAndUploadMnemonic,
} from "@/app/lib/utils/recovery";
import {
  PasswordField,
  MnemonicField,
  RECOVERY_LINK_CLASS,
  RecoveryNote,
  NewPasswordFields,
  seedWordsFor,
  type SeedWords,
  useNewPassword,
  UNLOCK_PASSWORD_DOCS_URL,
} from "./_shared";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { MnemonicBackupDialog } from "@/components/page-sections/settings/MnemonicBackupDialog";
import { markRecoverySeedSaved } from "@/app/lib/utils/recoverySeedBackup";

/**
 * A gate has no way out but its own buttons: the centred header draws no
 * close button, and `onClose` (Escape, a click on the page behind) does
 * nothing.
 */
const stayOpen = () => {};

/**
 * Blocking recovery dialog shown after OAuth login when the backend
 * signals the account needs password setup (`signup`), password entry
 * (`unlock`), or a network-retry (`unknown`). The `proceed` branch is
 * a fast-path that calls `mark_recovery_skipped` and auto-closes — the
 * user sees nothing.
 *
 * Consumes the `activeRecoveryCheckAtom` set by `RecoveryEventListener`
 * from the Rust `oauth_recovery_check_needed` event.
 *
 * All domain decisions live in Rust: passphrase scoring, gate state,
 * error mapping. This component only renders state and captures input.
 *
 * Each branch renders inside the shared `Dialog` with nothing to close it
 * (`stayOpen`), so it matches the app's other dialogs while staying a
 * gate the user must resolve.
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
 *
 * A Google, Apple or GitHub account has never seen its recovery seed (the
 * app made it), so once the password is saved the same gate shows the seed
 * once: Continue records it as saved (Settings, Security then says when),
 * Not now leaves it "Not saved yet" with Back up now in Settings. The words
 * come through the one reveal path (`getMnemonic`, Rust's
 * `get_drive_mnemonic`), are held only while that step is up and are never
 * logged or stored here. An access-key account typed its seed to sign in,
 * so it goes straight on.
 */
const SignupBranch: React.FC<{
  onDone: () => void;
  onFailed: () => Promise<void>;
}> = ({ onDone, onFailed }) => {
  const newPassword = useNewPassword();
  const { password } = newPassword;
  const [submitting, setSubmitting] = useState(false);
  const canSubmit = !submitting && newPassword.ready;
  const { authType, getMnemonic, polkadotAddress } = useWalletAuth();
  const showsSeed = authType !== "mnemonic";
  const [seed, setSeed] = useState<string | null>(null);

  const finish = useCallback(() => {
    setSeed(null);
    onDone();
  }, [onDone]);

  const handleSeedSaved = useCallback(() => {
    if (polkadotAddress) {
      // Not awaited: a record that fails leaves "Not saved yet" in Settings,
      // which is the honest answer, and must not hold up setup.
      markRecoverySeedSaved(polkadotAddress).catch((err) => {
        console.warn("[AccountRecovery] could not record that the seed was saved:", err);
      });
    }
    finish();
  }, [polkadotAddress, finish]);

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await sealAndUploadMnemonic(password);
      toast.success("Unlock password set. Your account is now protected.");
      // The seal just put the seed in the session, so it can be shown. If
      // it cannot be read, setup goes on and Settings offers Back up now.
      const words = showsSeed ? await getMnemonic().catch(() => null) : null;
      if (words) {
        setSeed(words);
      } else {
        onDone();
      }
    } catch (err) {
      toast.error(`Could not set unlock password: ${errorMessage(err)}`);
      await onFailed().catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, password, onDone, onFailed, showsSeed, getMnemonic]);

  if (seed) {
    return (
      <MnemonicBackupDialog
        open
        variant="setup"
        mnemonic={seed}
        onConfirm={handleSeedSaved}
        onNotNow={finish}
      />
    );
  }

  return (
    <Dialog
      open
      onClose={stayOpen}
      layer="gate"
      header="center"
      title="Protect your account"
      subtitle="Set an unlock password to open your files on other computers and on the web."
      icon={<Icons.ShieldTick />}
      onOpenAutoFocus={focusDialogCard}
    >
      <RecoveryNote
        action={
          <button
            type="button"
            onClick={() => openUrl(UNLOCK_PASSWORD_DOCS_URL)}
            className={RECOVERY_LINK_CLASS}
          >
            Learn how this works
          </button>
        }
      >
        {showsSeed
          ? "Your files are encrypted with your recovery seed, not this password. You'll see the seed next."
          : "Your files are encrypted with your recovery seed, not this password."}
      </RecoveryNote>

      <NewPasswordFields
        value={newPassword}
        label="Create unlock password"
        placeholder="Create a strong password"
        onSubmit={handleSubmit}
      />

      <Button
        type="button"
        variant="primary"
        size="gate"
        onClick={handleSubmit}
        disabled={!canSubmit}
        loading={submitting}
      >
        {submitting ? "Saving..." : "Save password"}
      </Button>
    </Dialog>
  );
};

// ---------------------------------------------------------------------------
// Unlock — returning user on a fresh device enters their password
// ---------------------------------------------------------------------------

const UnlockBranch: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [showPhraseRestore, setShowPhraseRestore] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const forgotId = useId();
  const setSyncRequiresReauth = useSetAtom(syncRequiresReauthAtom);
  const { authType, logout } = useWalletAuth();
  const router = useRouter();

  // Mnemonic users reach this dialog via the mount-time self-heal when
  // their keychain is locked/empty but a server blob exists (they set an
  // unlock password in settings). Unlike OAuth users they hold a second,
  // fully independent recovery path (signing in again with their access
  // key), so this gate must not be a dead end for them when
  // the unlock password is forgotten.
  const canEscapeToSeedPhrase = authType === "mnemonic";
  const seedWords = seedWordsFor(authType);

  const handleSeedPhraseEscape = useCallback(() => {
    // `?reauth=1` keeps the login page from bouncing an authenticated
    // user home. Close the dialog first so it doesn't sit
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
      // The files open again, so the re-auth banner has nothing left to ask.
      setSyncRequiresReauth(false);
      toast.success("Account unlocked.");
      onDone();
    } catch (err) {
      // Rust words every refusal, the wrong password included
      // (`kind: "WrongUnlockPassword"`), so its message is shown as is.
      setError(errorMessage(err));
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
    <Dialog
      open
      onClose={stayOpen}
      layer="gate"
      header="center"
      title={showPhraseRestore ? "Restore access" : "Unlock your account"}
      subtitle={
        showPhraseRestore
          ? `Enter your ${seedWords.name} and choose a new unlock password.`
          : "Enter your unlock password to open your files on this computer."
      }
      icon={showPhraseRestore ? <Icons.Key /> : <Icons.LockClosed />}
    >
      {showPhraseRestore ? (
        <PhraseRestoreForm
          seedWords={seedWords}
          onDone={onDone}
          onBack={() => setShowPhraseRestore(false)}
        />
      ) : (
        <>
          <PasswordField
            label="Unlock password"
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
            className={RECOVERY_LINK_CLASS}
            onClick={() => setShowForgot((v) => !v)}
          >
            Forgot your password?
          </button>
          {showForgot && (
            <RecoveryNote
              id={forgotId}
              action={
                <>
                  <button
                    type="button"
                    className={RECOVERY_LINK_CLASS}
                    onClick={() => setShowPhraseRestore(true)}
                  >
                    {canEscapeToSeedPhrase ? "Set a new password" : "Use your recovery seed"}
                  </button>
                  {canEscapeToSeedPhrase && (
                    <button
                      type="button"
                      onClick={handleSeedPhraseEscape}
                      className={RECOVERY_LINK_CLASS}
                    >
                      Sign in with your access key
                    </button>
                  )}
                </>
              }
            >
              {canEscapeToSeedPhrase
                ? "We never see your unlock password, so we can't reset it. You can set a new one with your access key, or sign in with your access key instead."
                : "We never see your unlock password, so we can't reset it. If you have your recovery seed, you can use it to set a new one."}
            </RecoveryNote>
          )}

          <Button
            type="button"
            variant="primary"
            size="gate"
            onClick={handleSubmit}
            disabled={!canSubmit}
            loading={submitting}
          >
            {submitting ? "Unlocking…" : "Unlock"}
          </Button>
          <button
            type="button"
            className={cn(RECOVERY_LINK_CLASS, "self-center")}
            onClick={() => void logout("/login")}
          >
            Use a different account
          </button>
        </>
      )}
    </Dialog>
  );
};

const PhraseRestoreForm: React.FC<{
  seedWords: SeedWords;
  onDone: () => void;
  onBack: () => void;
}> = ({ seedWords, onDone, onBack }) => {
  const [mnemonic, setMnemonic] = useState("");
  const newPassword = useNewPassword();
  const next = newPassword.password;
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const setSyncRequiresReauth = useSetAtom(syncRequiresReauthAtom);
  const canSubmit = !submitting && mnemonic.trim().length > 0 && newPassword.ready;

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
      setPhraseError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, mnemonic, next, onDone, setSyncRequiresReauth]);

  return (
    <>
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
      <NewPasswordFields
        value={newPassword}
        label="New unlock password"
        placeholder="Enter a strong password"
        onSubmit={handleSubmit}
      />
      <Button
        type="button"
        variant="primary"
        size="gate"
        onClick={handleSubmit}
        disabled={!canSubmit}
        loading={submitting}
      >
        {submitting ? "Restoring..." : "Restore and set password"}
      </Button>
      <button
        type="button"
        onClick={onBack}
        disabled={submitting}
        className={cn(RECOVERY_LINK_CLASS, "self-center")}
      >
        Back to unlock password
      </button>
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
  const { logout } = useWalletAuth();
  const [retrying, setRetrying] = useState(false);
  // A try that reached nothing again leaves this same dialog up, so it says so.
  const [stillNoAnswer, setStillNoAnswer] = useState(false);
  const handleRetry = useCallback(async () => {
    setRetrying(true);
    setStillNoAnswer(false);
    try {
      await onRetry();
      // An answer takes this branch away, and this goes with it.
      setStillNoAnswer(true);
    } catch (err) {
      // Being offline answers "unknown" without throwing; this is the call
      // itself failing.
      console.error("[AccountRecoveryDialog] recovery retry failed:", err);
      toast.error(
        "Couldn't reach the recovery service. Check your connection and try again."
      );
    } finally {
      setRetrying(false);
    }
  }, [onRetry]);

  return (
    <Dialog
      open
      onClose={stayOpen}
      layer="gate"
      header="center"
      title="Check your connection"
      subtitle="We couldn't reach the recovery service. Make sure you're online and try again."
      icon={<WifiOff />}
      onOpenAutoFocus={focusDialogCard}
    >
      <Button
        type="button"
        variant="primary"
        size="gate"
        onClick={handleRetry}
        loading={retrying}
      >
        {retrying ? "Retrying..." : "Try again"}
      </Button>
      <button
        type="button"
        className={cn(RECOVERY_LINK_CLASS, "self-center")}
        onClick={() => void logout("/login")}
      >
        Use a different account
      </button>
      {stillNoAnswer && (
        <p role="status" className="text-center text-body-04 text-drive-text-muted">
          Still no answer. Check your connection, or try again in a minute.
        </p>
      )}
    </Dialog>
  );
};
