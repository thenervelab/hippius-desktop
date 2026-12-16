"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  OctagonAlert,
  X,
} from "lucide-react";

import { FramedDialog } from "@/components/ui/FramedDialog";
import { Button, Icons, Input } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { IconComponent } from "@/app/lib/types";
import { useMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";

interface MnemonicBackupDialogProps {
  open: boolean;
  mnemonic: string;
  onConfirm: () => void;
  onClose?: () => void;
}

const MIN_PASSWORD_LENGTH = 8;

const SECURITY_TIPS: { icon: IconComponent; text: string }[] = [
  { icon: Icons.Pencil, text: "Write it on paper — never take a digital photo" },
  { icon: Icons.LockClosed, text: "Store in a fireproof and waterproof safe" },
  { icon: Icons.EyeOutline, text: "Never share it with anyone, including support staff" },
  { icon: Icons.Files, text: "Keep copies in multiple secure locations" },
  { icon: Icons.TriangleAlert, text: "Never store in email, cloud storage, or screenshots" },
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
    <div className="flex items-center gap-2">
      {([1, 2] as const).map((s) => {
        const active = s === current;
        return (
          <button
            key={s}
            type="button"
            aria-label={`Go to step ${s}`}
            aria-current={active ? "step" : undefined}
            onClick={() => onSelect(s)}
            className={cn(
              "h-1 w-8 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
              active
                ? "bg-drive-accent"
                : "bg-drive-nav-active hover:bg-drive-text-subtle"
            )}
          />
        );
      })}
    </div>
  );
}

export function MnemonicBackupDialog({
  open,
  mnemonic,
  onConfirm,
  onClose,
}: MnemonicBackupDialogProps) {
  const [step, setStep] = useState<Step>(1);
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

  const clipboardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      setStep(1);
      setShowMnemonic(false);
      setCopied(false);
      setShowEncryptForm(false);
      setEncryptPassword("");
      setEncryptConfirm("");
      setIsCreatingBackup(false);
      setBackupCreated(false);
    } else {
      setEncryptPassword("");
      setEncryptConfirm("");
      setShowMnemonic(false);
      if (clipboardTimerRef.current) {
        clearTimeout(clipboardTimerRef.current);
        clipboardTimerRef.current = null;
      }
    }
  }, [open]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(mnemonic);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      // Clear clipboard after 30 seconds for security
      if (clipboardTimerRef.current) clearTimeout(clipboardTimerRef.current);
      clipboardTimerRef.current = setTimeout(() => {
        navigator.clipboard.writeText("").catch((err: unknown) =>
          console.warn(
            "[MnemonicBackupDialog] Failed to clear clipboard:",
            err
          )
        );
        clipboardTimerRef.current = null;
      }, 30000);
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

  return (
    <FramedDialog
      open={open}
      onClose={handleClose}
      title={step === 1 ? "Secure Your Recovery Seed" : "Your Recovery Seed"}
      icon={<Icons.ShieldTick className="size-5 text-white" />}
      maxWidth="max-w-[680px]"
      stepIndicator={<StepIndicator current={step} onSelect={goToStep} />}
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
          onConfirm={onConfirm}
        />
      )}
      </div>
    </FramedDialog>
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
    <>
      <p className="mb-5 text-center text-body-03 text-drive-text-muted">
        Your recovery seed is the only way to restore access to your account
        and encrypted files.
      </p>

      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          {tips.map(({ icon: Icon, text }, i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-lg border border-drive-border bg-drive-muted p-3"
            >
              <Icon className="size-4 flex-shrink-0 text-drive-icon" />
              <span className="text-body-03 text-drive-text">
                {text}
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <OctagonAlert className="size-4 text-drive-warning" />
            <p className="text-body-03 text-drive-text">
              Important
            </p>
          </div>
          <div className="flex items-start gap-2">
            <ArrowRight className="mt-0.5 size-4 flex-shrink-0 text-drive-text-subtle" />
            <p className="text-body-03 text-drive-text-muted">
              Make sure no one is watching your screen before proceeding.
              Anyone with these words gains full access to your account and
              files.
            </p>
          </div>
        </div>

        <Button
          variant="primary"
          size="gate"
          onClick={onNext}
        >
          I Understand, Show My Recovery Seed
        </Button>
      </div>
    </>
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
  onConfirm: () => void;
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
  onConfirm,
}: Step2Props) {
  const passwordsMismatch =
    encryptPassword.length > 0 &&
    encryptConfirm.length > 0 &&
    encryptPassword !== encryptConfirm;

  return (
    <>
      <p className="mb-5 text-center text-body-03 text-drive-text-muted">
        Write down each word in order and store it somewhere safe.
      </p>

      <div className="flex flex-col gap-4">
        {/* Word grid */}
        <div className="relative rounded-lg border border-drive-border bg-drive-muted p-4">
          <div
            className={cn(
              "grid grid-cols-3 gap-2 transition-all duration-200",
              !showMnemonic && "blur-md select-none"
            )}
          >
            {words.map((word, index) => (
              <div
                key={index}
                className="flex items-center gap-2 rounded-md border border-drive-border bg-drive-surface px-3 py-2"
              >
                <span className="w-5 text-right font-mono text-body-04 text-drive-text-muted">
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
              <div className="flex items-center gap-2 rounded-md border border-drive-border bg-drive-surface px-4 py-2">
                <EyeOff className="size-4 text-drive-icon" />
                <span className="text-body-03 text-drive-text">
                  Hidden
                </span>
              </div>
            </button>
          )}
        </div>

        {/* Action row */}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="compact"
            onClick={onToggleShow}
          >
            {showMnemonic ? (
              <>
                <EyeOff className="size-4" /> Hide
              </>
            ) : (
              <>
                <Eye className="size-4" /> Show
              </>
            )}
          </Button>
          <Button
            variant="secondary"
            size="compact"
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
              size="compact"
              onClick={onToggleEncryptForm}
            >
              {showEncryptForm ? (
                <>
                  <X className="size-4" /> Close Download
                </>
              ) : (
                <>
                  <Download className="size-4" /> Download Encrypted Backup
                </>
              )}
            </Button>
          )}
          {backupCreated && (
            <div className="flex items-center gap-2 px-3 py-2 text-body-03 text-drive-success">
              <Check className="size-4" /> Encrypted backup saved
            </div>
          )}
        </div>

        {/* Inline encrypt form — inline (no card wrapper) per Figma */}
        {showEncryptForm && (
          <div className="flex flex-col gap-3">
            <p className="text-body-03 text-drive-text-muted">
              Encrypt your recovery seed with a password and save it as a
              file.
            </p>
            <Input
              type="password"
              autoComplete="new-password"
              placeholder="Create Password"
              value={encryptPassword}
              onChange={(e) => onEncryptPasswordChange(e.target.value)}
            />
            <Input
              type="password"
              autoComplete="new-password"
              placeholder="Confirm Password"
              value={encryptConfirm}
              onChange={(e) => onEncryptConfirmChange(e.target.value)}
            />
            {passwordsMismatch && (
              <p className="text-body-04 text-drive-danger">Passwords do not match</p>
            )}
            <Button
              variant="primary"
              size="compact"
              onClick={onEncryptedBackup}
              disabled={!passwordsValid || isCreatingBackup}
              loading={isCreatingBackup}
              className="self-start"
            >
              {isCreatingBackup ? "Encrypting..." : "Encrypt & Save"}
            </Button>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <OctagonAlert className="size-4 text-drive-warning" />
            <p className="text-body-03 text-drive-text">
              Important
            </p>
          </div>
          <div className="flex items-start gap-2">
            <ArrowRight className="mt-0.5 size-4 flex-shrink-0 text-drive-text-subtle" />
            <p className="text-body-03 text-drive-text-muted">
              Anyone with these words can take over your account. Hide the
              screen once you&apos;re done.
            </p>
          </div>
        </div>

        <Button
          variant="primary"
          size="gate"
          onClick={onConfirm}
        >
          I Have Written It Down
        </Button>
      </div>
    </>
  );
}
