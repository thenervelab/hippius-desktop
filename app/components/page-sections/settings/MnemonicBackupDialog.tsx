"use client";

import { useState, useEffect, useCallback, useMemo, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  X,
} from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import Checkbox from "@/components/ui/Checkbox";
import { Button, Icons, Input } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { IconComponent } from "@/app/lib/types";
import { copySecret } from "@/app/lib/utils/copiedSecret";
import { useMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";
import { RECOVERY_LINK_CLASS } from "@/components/recovery/_shared";

interface MnemonicBackupDialogProps {
  open: boolean;
  mnemonic: string;
  /** The seed was saved: "I have written it down", or setup's Continue. */
  onConfirm: () => void;
  onClose?: () => void;
  /**
   * `backup` (the default): Settings' two steps, the tips then the words.
   * `setup`: shown once, right after a Google, Apple or GitHub account sets
   * its first unlock password. It opens on the words, Continue waits for the
   * "I saved my recovery seed safely" tick, and Not now (`onNotNow`) is the
   * only other way out: no close button, and Escape or a click outside does
   * nothing, so the seed is never skipped by accident.
   */
  variant?: "backup" | "setup";
  /** Setup only: leave without saving. */
  onNotNow?: () => void;
}

/** A gate has no way out but its own buttons. */
const stayOpen = () => {};

const MIN_PASSWORD_LENGTH = 8;

const SECURITY_TIPS: { icon: IconComponent; text: string }[] = [
  { icon: Icons.Pencil, text: "Write it on paper and keep it somewhere safe" },
  { icon: Icons.Files, text: "Keep a second copy in another place" },
  { icon: Icons.EyeOutline, text: "Never share it, not even with support" },
  { icon: Icons.TriangleAlert, text: "Never keep it in email, cloud storage or a photo" },
];

type Step = 1 | 2;

function StepIndicator({
  current,
  onSelect,
}: {
  current: Step;
  onSelect: (step: Step) => void;
}) {
  return (
    <span className="-mt-1 mb-1 flex items-center gap-2">
      {([1, 2] as const).map((s) => {
        const active = s === current;
        return (
          <button
            key={s}
            type="button"
            aria-label={`Go to step ${s}`}
            aria-current={active ? "step" : undefined}
            onClick={() => onSelect(s)}
            className="group flex h-6 items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
          >
            <span
              className={cn(
                "h-1 w-8 rounded-full transition-colors",
                active ? "bg-drive-accent" : "bg-drive-nav-active group-hover:bg-drive-text-subtle",
              )}
            />
          </button>
        );
      })}
    </span>
  );
}

export function MnemonicBackupDialog({
  open,
  mnemonic,
  onConfirm,
  onClose,
  variant = "backup",
  onNotNow,
}: MnemonicBackupDialogProps) {
  const isSetup = variant === "setup";
  const firstStep: Step = isSetup ? 2 : 1;
  const [step, setStep] = useState<Step>(firstStep);
  const [seedSaved, setSeedSaved] = useState(false);
  const [direction, setDirection] = useState<"forward" | "backward">("forward");
  const [showMnemonic, setShowMnemonic] = useState(false);
  const [copied, setCopied] = useState(false);

  // Step 2 holds the phrase (blurred until Show, which a capture could
  // still catch), so the window stays out of screen capture while it is up.
  useMainWindowCaptureProtection(open && step === 2);

  // Direction-aware step navigation. Setting direction in the same React
  // render as the step swap means the keyed wrapper below re-mounts with
  // the correct enter animation (slide-in from right for forward,
  // slide-in from left for backward).
  const goToStep = useCallback(
    (next: Step) => {
      if (next === step) return;
      setDirection(next > step ? "forward" : "backward");
      setStep(next);
    },
    [step]
  );

  const [showEncryptForm, setShowEncryptForm] = useState(false);
  const [encryptPassword, setEncryptPassword] = useState("");
  const [encryptConfirm, setEncryptConfirm] = useState("");
  const [isCreatingBackup, setIsCreatingBackup] = useState(false);
  const [backupCreated, setBackupCreated] = useState(false);

  const words = useMemo(() => mnemonic.split(" "), [mnemonic]);

  const canClose = !isCreatingBackup;

  const handleClose = useCallback(() => {
    if (!canClose) return;
    if (onClose) {
      onClose();
    } else {
      onConfirm();
    }
  }, [canClose, onClose, onConfirm]);

  useEffect(() => {
    if (open) {
      setStep(firstStep);
      setSeedSaved(false);
      setShowMnemonic(false);
      setCopied(false);
      setShowEncryptForm(false);
      setEncryptPassword("");
      setEncryptConfirm("");
      setIsCreatingBackup(false);
      setBackupCreated(false);
    } else {
      setSeedSaved(false);
      setEncryptPassword("");
      setEncryptConfirm("");
      setShowMnemonic(false);
    }
  }, [open, firstStep]);

  const handleCopy = async () => {
    try {
      // Off the clipboard again in 30 seconds, also once this is closed.
      await copySecret(mnemonic);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy to clipboard:", err);
    }
  };

  const handleEncryptedBackup = async () => {
    if (isCreatingBackup) return;
    setIsCreatingBackup(true);

    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { invoke } = await import("@tauri-apps/api/core");
      const { downloadDir } = await import("@tauri-apps/api/path");

      let saveDir = "";
      try {
        saveDir = await downloadDir();
      } catch {
        // Fall back to filename only
      }
      const fileName = `hippius-recovery-backup-${new Date()
        .toISOString()
        .slice(0, 10)}.zip`;
      const filePath = await save({
        filters: [{ name: "Zip Archive", extensions: ["zip"] }],
        defaultPath: saveDir ? `${saveDir}/${fileName}` : fileName,
      });

      if (!filePath) {
        setIsCreatingBackup(false);
        return;
      }

      await invoke("create_encrypted_backup", {
        mnemonic,
        password: encryptPassword,
        outputPath: filePath,
      });

      setBackupCreated(true);
      setShowEncryptForm(false);
      setEncryptPassword("");
      setEncryptConfirm("");
    } catch (err) {
      console.error("Backup file save failed:", err);
      toast.error("Failed to save encrypted backup. Please try again.");
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const passwordsValid =
    encryptPassword.length >= MIN_PASSWORD_LENGTH &&
    encryptPassword === encryptConfirm;

  if (!mnemonic) return null;

  // Setup's last row: the tick, then Continue (which waits for it) and Not
  // now. Settings' is the one button it always had.
  const confirmRow: ReactNode = isSetup ? (
    <>
      {/* Our checkbox is not a form control, so a label alone would leave a
          click on the words doing nothing. The box handles its own. */}
      <label
        className="flex cursor-pointer items-center gap-2 self-start text-body-03 text-drive-text"
        onClick={() => setSeedSaved((v) => !v)}
      >
        <Checkbox
          checked={seedSaved}
          onChange={() => setSeedSaved((v) => !v)}
          ariaLabel="I saved my recovery seed safely"
          size="md"
        />
        I saved my recovery seed safely
      </label>
      <Button
        variant="primary"
        size="gate"
        onClick={onConfirm}
        disabled={!seedSaved || isCreatingBackup}
      >
        Continue
      </Button>
      {/* The setup gates' quiet way out, as "Use a different account". */}
      <button
        type="button"
        className={cn(RECOVERY_LINK_CLASS, "self-center")}
        onClick={() => onNotNow?.()}
        disabled={isCreatingBackup}
      >
        Not now
      </button>
    </>
  ) : (
    <Button variant="primary" size="gate" onClick={onConfirm}>
      I have written it down
    </Button>
  );

  return (
    <Dialog
      open={open}
      onClose={isSetup ? stayOpen : handleClose}
      layer="gate"
      {...(isSetup
        ? {
            header: "center" as const,
            icon: <Icons.Key />,
            title: "Save your recovery seed",
            subtitle: `If you forget your unlock password, these ${words.length} words are the only way back into your files. Hippius can't recover them for you.`,
          }
        : {
            title: step === 1 ? "Secure your recovery seed" : "Your recovery seed",
            eyebrow: <StepIndicator current={step} onSelect={goToStep} />,
            description:
              step === 1
                ? `These ${words.length} words are the only way back into your account and your encrypted files. Anyone who has them has both.`
                : "Write down each word in order. Hide the words again when you are done.",
          })}
    >
      <div
        key={step}
        className={cn(
          direction === "forward"
            ? "animate-tooltip-reveal-right"
            : "animate-tooltip-reveal-left"
        )}
      >
      {step === 1 ? (
        <Step1Warning tips={SECURITY_TIPS} onNext={() => goToStep(2)} />
      ) : (
        <Step2Reveal
          words={words}
          showMnemonic={showMnemonic}
          onToggleShow={() => setShowMnemonic((v) => !v)}
          copied={copied}
          onCopy={handleCopy}
          showEncryptForm={showEncryptForm}
          onToggleEncryptForm={() => setShowEncryptForm((v) => !v)}
          encryptPassword={encryptPassword}
          onEncryptPasswordChange={setEncryptPassword}
          encryptConfirm={encryptConfirm}
          onEncryptConfirmChange={setEncryptConfirm}
          passwordsValid={passwordsValid}
          isCreatingBackup={isCreatingBackup}
          backupCreated={backupCreated}
          onEncryptedBackup={handleEncryptedBackup}
          confirmRow={confirmRow}
        />
      )}
      </div>
    </Dialog>
  );
}

function Step1Warning({
  tips,
  onNext,
}: {
  tips: typeof SECURITY_TIPS;
  onNext: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ul className="divide-y divide-drive-border rounded-lg border border-drive-border bg-drive-surface">
        {tips.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-2.5 px-3 py-2.5 text-body-03 text-drive-text">
            <Icon className="size-4 shrink-0 text-drive-icon" />
            {text}
          </li>
        ))}
      </ul>
      <p className="text-body-04 text-drive-text-muted">
        Make sure nobody else can see your screen.
      </p>
      <Button variant="primary" size="gate" onClick={onNext}>
        Show my recovery seed
      </Button>
    </div>
  );
}

interface Step2Props {
  words: string[];
  showMnemonic: boolean;
  onToggleShow: () => void;
  copied: boolean;
  onCopy: () => void;
  showEncryptForm: boolean;
  onToggleEncryptForm: () => void;
  encryptPassword: string;
  onEncryptPasswordChange: (v: string) => void;
  encryptConfirm: string;
  onEncryptConfirmChange: (v: string) => void;
  passwordsValid: boolean;
  isCreatingBackup: boolean;
  backupCreated: boolean;
  onEncryptedBackup: () => void;
  /** The row under everything: what saving the seed looks like here. */
  confirmRow: ReactNode;
}

function Step2Reveal({
  words,
  showMnemonic,
  onToggleShow,
  copied,
  onCopy,
  showEncryptForm,
  onToggleEncryptForm,
  encryptPassword,
  onEncryptPasswordChange,
  encryptConfirm,
  onEncryptConfirmChange,
  passwordsValid,
  isCreatingBackup,
  backupCreated,
  onEncryptedBackup,
  confirmRow,
}: Step2Props) {
  const passwordsMismatch =
    encryptPassword.length > 0 &&
    encryptConfirm.length > 0 &&
    encryptPassword !== encryptConfirm;

  return (
    <div className="flex flex-col gap-4">
      {/* Word grid */}
      <div className="relative rounded-lg border border-drive-border bg-drive-muted p-2">
        <div
          className={cn(
            "grid grid-cols-3 gap-2 transition-all duration-200",
            !showMnemonic && "blur-md select-none"
          )}
        >
          {words.map((word, index) => (
            <div
              key={index}
              className="flex items-center gap-1.5 rounded-md border border-drive-border bg-drive-surface px-2 py-1.5"
            >
              <span className="w-5 shrink-0 text-right font-mono text-body-04 text-drive-text-muted">
                {index + 1}.
              </span>
              <span className="text-body-03 text-drive-text">
                {word}
              </span>
            </div>
          ))}
        </div>

        {!showMnemonic && (
          <button
            type="button"
            onClick={onToggleShow}
            className="absolute inset-0 flex items-center justify-center rounded-lg bg-drive-muted/60"
          >
            <span className="flex h-[30px] items-center gap-1.5 rounded-md border border-drive-border bg-drive-surface px-3 text-body-03 text-drive-text">
              <Eye aria-hidden className="size-4 text-drive-icon" />
              Show the words
            </span>
          </button>
        )}
      </div>

      {/* Action row */}
      <div className="flex flex-wrap gap-2">
        {/* While they are hidden, the button over the words shows them. */}
        {showMnemonic && (
          <Button variant="secondary" size="xs" onClick={onToggleShow}>
            <EyeOff className="size-4" /> Hide
          </Button>
        )}
        <Button
          variant="secondary"
          size="xs"
          onClick={onCopy}
        >
          {copied ? (
            <>
              <Check className="size-4 text-drive-success" /> Copied
            </>
          ) : (
            <>
              <Copy className="size-4" /> Copy
            </>
          )}
        </Button>
        {!backupCreated && (
          <Button
            variant="secondary"
            size="xs"
            onClick={onToggleEncryptForm}
          >
            {showEncryptForm ? (
              <>
                <X className="size-4" /> Cancel download
              </>
            ) : (
              <>
                <Download className="size-4" /> Encrypted file
              </>
            )}
          </Button>
        )}
        {backupCreated && (
          <div className="flex items-center gap-1.5 text-body-03 text-drive-success">
            <Check className="size-4" /> Encrypted file saved
          </div>
        )}
      </div>

      {showEncryptForm && (
        <div className="flex flex-col gap-3">
          <p className="text-body-04 text-drive-text-muted">
            Saves your recovery seed as a file only this password can open.
          </p>
          <Input
            type="password"
            fieldSize="gate"
            autoComplete="new-password"
            label="Password for the file"
            placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
            value={encryptPassword}
            onChange={(e) => onEncryptPasswordChange(e.target.value)}
          />
          <Input
            type="password"
            fieldSize="gate"
            autoComplete="new-password"
            label="Confirm password"
            value={encryptConfirm}
            onChange={(e) => onEncryptConfirmChange(e.target.value)}
            error={passwordsMismatch ? "Passwords do not match" : undefined}
          />
          <Button
            variant="secondary"
            size="xs"
            onClick={onEncryptedBackup}
            disabled={!passwordsValid || isCreatingBackup}
            loading={isCreatingBackup}
            className="self-start"
          >
            {isCreatingBackup ? "Encrypting..." : "Save encrypted file"}
          </Button>
        </div>
      )}

      {confirmRow}
    </div>
  );
}
