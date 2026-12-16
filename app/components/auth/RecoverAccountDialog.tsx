"use client";

/**
 * Recover-an-account flow.
 *
 * For a user who has their backed-up mnemonic but has lost access to their
 * sign-in method. All business logic is in Rust; this component only
 * orchestrates the three IPCs and renders progress:
 *   1. `list_recoverable_accounts(mnemonic)` — which accounts this seed can restore
 *   2. `recover_account_files(mnemonic, ownerAddress, destinationDir)` — pull + decrypt
 *   3. `cancel_account_recovery()` — request an in-flight pull to stop
 * and listens to the `recovery_progress` event for a determinate bar.
 *
 * While files are being recovered the dialog stays up: there is no close
 * button and Escape and a click outside do nothing, because closing it would
 * leave the run going with nowhere to see it or stop it. Stop is the way out.
 *
 * The mnemonic lives in component state only while the dialog is open and is
 * cleared on close.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import {
  inputFieldCompactControlClassName,
  inputFieldCompactShellClassName,
} from "@/components/ui/input";
import { focusFirstControl } from "@/app/lib/utils/focus-first-control";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/utils/errorUtils";
import { useMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";

interface RecoverableAccount {
  ownerAddress: string;
  scope: string;
}

interface RecoverySummary {
  folders: number;
  filesRecovered: number;
  filesFailed: number;
  bytes: number;
  errors: string[];
  cancelled: boolean;
}

interface RecoveryProgress {
  filesDone: number;
  filesTotal: number;
  bytes: number;
  label: string;
  file: string;
}

type Step = "input" | "select" | "running" | "done";

/** The line under the title on each step; the last two say it in the body. */
const STEP_SUBTITLE: Record<Step, string | undefined> = {
  input:
    "Paste the 12 words you backed up: your recovery seed or access key. We'll find the account and download its files to a folder you choose.",
  select: "Choose the account to recover and where to save its files.",
  running: undefined,
  done: undefined,
};

const ERROR_CLASS = "text-body-04 text-drive-danger";

/** While files are being recovered, closing does nothing (see above). */
const stayOpen = () => {};

/** "1 file", "12 files". */
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Rust's reason, or that there is no connection, which its reason hides. */
const failureText = (err: unknown) =>
  navigator.onLine ? errorMessage(err) : "You're offline. Connect to the internet and try again.";

function shortAddr(addr: string): string {
  return addr.length > 16 ? `${addr.slice(0, 8)}…${addr.slice(-6)}` : addr;
}

export function RecoverAccountDialog({
  open: isOpen,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>("input");
  const [mnemonic, setMnemonic] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<RecoverableAccount[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [destDir, setDestDir] = useState<string | null>(null);
  const [progress, setProgress] = useState<RecoveryProgress | null>(null);
  const [summary, setSummary] = useState<RecoverySummary | null>(null);
  const [stopping, setStopping] = useState(false);
  // Goes up on every reset, so an answer to a question asked before the
  // dialog was closed does not move the next one on.
  const session = useRef(0);
  // The pasted phrase shows in clear text on the first step.
  useMainWindowCaptureProtection(
    isOpen && step === "input" && mnemonic.length > 0
  );
  const unlistenRef = useRef<UnlistenFn | null>(null);

  const reset = useCallback(() => {
    session.current += 1;
    setStep("input");
    setMnemonic("");
    setBusy(false);
    setError(null);
    setAccounts([]);
    setSelected(null);
    setDestDir(null);
    setProgress(null);
    setSummary(null);
    setStopping(false);
  }, []);

  // Tear down the progress listener whenever the dialog closes or unmounts so a
  // stale subscription never leaks across opens.
  useEffect(() => {
    if (!isOpen) {
      unlistenRef.current?.();
      unlistenRef.current = null;
      reset();
    }
    return () => {
      unlistenRef.current?.();
      unlistenRef.current = null;
    };
  }, [isOpen, reset]);

  const handleFindAccounts = async () => {
    const phrase = mnemonic.trim();
    if (!phrase) {
      setError("Enter your recovery seed or access key.");
      return;
    }
    const asked = session.current;
    setBusy(true);
    setError(null);
    try {
      const found = await invoke<RecoverableAccount[]>("list_recoverable_accounts", { mnemonic: phrase });
      if (asked !== session.current) return;
      if (found.length === 0) {
        setError(
          "We found no account to recover with these words. If they are your access key, close this and choose Continue with access key. If they are your recovery seed, open Hippius on a computer where you're still signed in, then try again here."
        );
        return;
      }
      setAccounts(found);
      setSelected(found[0]?.ownerAddress ?? null);
      setStep("select");
    } catch (err) {
      if (asked === session.current) setError(failureText(err));
    } finally {
      if (asked === session.current) setBusy(false);
    }
  };

  const handleChooseFolder = async () => {
    const asked = session.current;
    try {
      const picked = await open({ directory: true, multiple: false, title: "Choose a folder to restore files into" });
      if (asked !== session.current || typeof picked !== "string") return;
      setDestDir(picked);
      setError(null);
    } catch {
      if (asked === session.current) setError("Couldn't open the folder picker. Try again.");
    }
  };

  const handleRecover = async () => {
    if (!selected || !destDir) return;
    setBusy(true);
    setError(null);
    setProgress(null);
    setStopping(false);
    setStep("running");

    try {
      unlistenRef.current?.();
      unlistenRef.current = await listen<RecoveryProgress>("recovery_progress", (e) => setProgress(e.payload));
      const result = await invoke<RecoverySummary>("recover_account_files", {
        mnemonic: mnemonic.trim(),
        ownerAddress: selected,
        destinationDir: destDir,
      });
      setSummary(result);
      setStep("done");
    } catch (err) {
      setError(failureText(err));
      setStep("select");
    } finally {
      setBusy(false);
      unlistenRef.current?.();
      unlistenRef.current = null;
    }
  };

  const handleStop = async () => {
    setStopping(true);
    try {
      await invoke("cancel_account_recovery");
    } catch {
      // Not heard: offer Stop again. The run may already be finishing.
      setStopping(false);
    }
  };

  const pct =
    progress && progress.filesTotal > 0
      ? Math.min(100, Math.round((progress.filesDone / progress.filesTotal) * 100))
      : 0;

  const running = step === "running";

  return (
    <Dialog
      open={isOpen}
      onClose={running ? stayOpen : onClose}
      // The centred header draws no close button, as in the recovery gates.
      header={running ? "center" : "start"}
      layer="gate"
      title="Recover an account"
      subtitle={STEP_SUBTITLE[step]}
      onOpenAutoFocus={focusFirstControl}
    >
      {step === "input" && (
        <>
          <div className={cn(inputFieldCompactShellClassName, "h-auto items-start py-2.5")}>
            <textarea
              value={mnemonic}
              onChange={(e) => setMnemonic(e.target.value)}
              placeholder="Enter or paste your 12 words"
              aria-label="Recovery seed or access key"
              rows={3}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className={cn(inputFieldCompactControlClassName, "h-auto min-h-[60px] resize-none")}
            />
          </div>
          {error && <p className={ERROR_CLASS}>{error}</p>}
          <Button type="button" variant="primary" size="gate" onClick={handleFindAccounts} loading={busy} disabled={busy}>
            Find my accounts
          </Button>
        </>
      )}

      {step === "select" && (
        <>
          <div className="flex flex-col gap-2">
            {accounts.map((acc) => (
              <button
                key={acc.ownerAddress}
                type="button"
                onClick={() => setSelected(acc.ownerAddress)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
                  selected === acc.ownerAddress
                    ? "border-drive-accent bg-drive-accent/5"
                    : "border-drive-border hover:bg-drive-row-active",
                )}
              >
                <span className="font-mono text-body-03 text-drive-text">{shortAddr(acc.ownerAddress)}</span>
                <span className="text-body-04 text-drive-text-muted">{acc.scope}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2.5">
            <Button type="button" variant="plain" size="compact" onClick={handleChooseFolder}>
              Choose folder
            </Button>
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-body-04",
                destDir ? "text-drive-text" : "text-drive-text-muted",
              )}
            >
              {destDir ?? "No folder selected"}
            </span>
          </div>
          {error && <p className={ERROR_CLASS}>{error}</p>}
          <Button
            type="button"
            variant="primary"
            size="gate"
            onClick={handleRecover}
            disabled={!selected || !destDir || busy}
            loading={busy}
          >
            Recover files
          </Button>
        </>
      )}

      {running && (
        <>
          <p role="status" className="text-body-03 text-drive-text">
            {stopping ? "Stopping after the current file…" : "Recovering your files…"}
          </p>
          <div
            role="progressbar"
            aria-label="Files recovered"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1 w-full overflow-hidden rounded-full bg-drive-border"
          >
            <div className="h-full rounded-full bg-drive-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <p className="truncate text-body-04 text-drive-text-muted">
            {progress ? `${progress.filesDone} of ${progress.filesTotal} files · ${progress.file}` : "Preparing…"}
          </p>
          <Button
            type="button"
            variant="plain"
            size="compact"
            onClick={() => void handleStop()}
            disabled={stopping}
            loading={stopping}
            className="self-end"
          >
            Stop
          </Button>
        </>
      )}

      {step === "done" && summary && (
        <>
          <div className="flex flex-col gap-1">
            <p className="text-body-03 text-drive-text">
              {summary.cancelled ? "Recovery stopped before it finished" : "Recovery complete"}
            </p>
            <p className="text-body-03 text-drive-text-muted">
              {count(summary.filesRecovered, "file")} recovered
              {summary.cancelled ? "" : ` from ${count(summary.folders, "folder")}`}
            </p>
            {summary.filesFailed > 0 && (
              <p className="text-body-03 text-drive-danger">
                {count(summary.filesFailed, "file")} could not be recovered
              </p>
            )}
          </div>
          {summary.errors.length > 0 && (
            <details className="text-body-04 text-drive-text-muted">
              <summary className="cursor-pointer">Show {count(summary.errors.length, "problem")}</summary>
              <ul className="mt-2 list-disc break-words pl-4">
                {summary.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </details>
          )}
          <Button type="button" variant="primary" size="gate" onClick={onClose}>
            Done
          </Button>
        </>
      )}
    </Dialog>
  );
}
