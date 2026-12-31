// "Sync Issues" dialog — surfaces files that hcfs-client has retried
// past the FILES_FAILED_REPEATEDLY threshold and given up on. The
// user is offered three escape hatches per file: retry now, skip for
// this session, or permanently exclude from sync.
//
// Chrome is the shared `FramedDialog` (decoration grid + icon badge +
// centered title + close button), so light/dark theming, padding,
// and the close-on-outside-click semantics match every other dialog
// in the app. Buttons are the shared `Button` UI primitive so the
// hover / active / corner-dot motion is consistent app-wide.
//
// Bulk actions appear once there are 2+ items — most users with a
// storm of failures want all-or-nothing, and per-row buttons alone
// force them to click N times. Bulk Retry/Skip fire immediately
// (non-destructive); bulk Exclude routes through ConfirmDialog
// because it's both destructive and irreversible from this surface.

"use client";

import { useCallback, useState } from "react";
import { useAtom, useAtomValue } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { failedFilesAtom, type FailedFileInfo } from "@/lib/store/syncAtoms";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { isRetryableFailedFile } from "@/app/lib/utils/failureMessage";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";
import { getFilePartsFromFileName } from "@/lib/utils";
import { cn } from "@/lib/utils";

export type FailedFileAction = "retry" | "skip" | "exclude";
type Action = FailedFileAction;

const ACTION_TO_COMMAND: Record<Action, string> = {
  retry: "sp_retry_file",
  skip: "sp_skip_file",
  exclude: "sp_exclude_file",
};

/**
 * What a toast says after Retry, Skip or Exclude: what now happens to the
 * file, in the words the dialog's own line uses ("skip until the app
 * restarts", "leave a file out of syncing"), never "sync cycle" or "session".
 */
export function failedFileDoneMessage(action: Action, count: number): string {
  const what = count === 1 ? "1 file" : `${count} files`;
  switch (action) {
    case "retry":
      return count === 1 ? "Trying again on the next sync" : `Trying ${what} again on the next sync`;
    case "skip":
      return count === 1 ? "Skipped until Hippius restarts" : `Skipped ${what} until Hippius restarts`;
    case "exclude":
      return count === 1 ? "Left out of syncing" : `Left ${what} out of syncing`;
  }
}

/** The title of a toast for an action that did not go through. */
export function failedFileErrorTitle(action: Action, what: string): string {
  const verb = action === "retry" ? "retry" : action === "skip" ? "skip" : "exclude";
  return `Couldn\u2019t ${verb} ${what}`;
}

// (label, path) is the unique pair the Rust IPC keys on; mirror it
// locally so optimistic-remove and per-row "in flight" tracking stay
// aligned across re-renders.
function rowKey(file: FailedFileInfo): string {
  return `${file.label}/${file.path}`;
}

export default function FailedFilesModal() {
  const [failedFiles, setFailedFiles] = useAtom(failedFilesAtom);
  const open = failedFiles !== null && failedFiles.length > 0;
  // Per-row action in flight — keys are `rowKey(file)`. Disables that
  // row's buttons so a double-click can't fire the same IPC twice and
  // a slow IPC can't leave the user wondering whether their click
  // registered.
  const [inFlight, setInFlight] = useState<Set<string>>(new Set());
  const [excludeAllOpen, setExcludeAllOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const removeFromList = useCallback(
    (predicate: (file: FailedFileInfo) => boolean) => {
      setFailedFiles((prev) => {
        if (!prev) return null;
        const next = prev.filter((f) => !predicate(f));
        return next.length > 0 ? next : null;
      });
    },
    [setFailedFiles],
  );

  const runAction = useCallback(
    async (file: FailedFileInfo, action: Action) => {
      const key = rowKey(file);
      if (inFlight.has(key)) return;
      setInFlight((prev) => new Set(prev).add(key));
      try {
        await invoke(ACTION_TO_COMMAND[action], {
          label: file.label,
          path: file.path,
        });
        toast.success(failedFileDoneMessage(action, 1), { duration: 4000 });
        removeFromList((f) => f.label === file.label && f.path === file.path);
      } catch (err) {
        toast.error(failedFileErrorTitle(action, file.fileName), { description: errorMessage(err) });
      } finally {
        setInFlight((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [inFlight, removeFromList],
  );

  const runBulk = useCallback(
    async (action: Action) => {
      // "Retry all" leaves out files hcfs has quarantined or refused: the
      // command would report success, clear their badges, and the next cycle
      // would skip them (or refuse them again, unreported). Skip and Exclude
      // still apply to everything — those are the two escape hatches that DO
      // work for such a file.
      const all = failedFiles ?? [];
      const targets =
        action === "retry" ? all.filter((f) => isRetryableFailedFile(f)) : all;
      if (targets.length === 0) return;
      setBulkBusy(true);
      // allSettled so a single Rust failure (e.g. file already removed
      // upstream) doesn't drop the rest. Failures get rolled into a
      // single error toast so the user isn't spammed.
      const results = await Promise.allSettled(
        targets.map((file) =>
          invoke(ACTION_TO_COMMAND[action], {
            label: file.label,
            path: file.path,
          }),
        ),
      );
      const succeeded: FailedFileInfo[] = [];
      const failed: { file: FailedFileInfo; error: unknown }[] = [];
      results.forEach((result, i) => {
        if (result.status === "fulfilled") {
          succeeded.push(targets[i]);
        } else {
          failed.push({ file: targets[i], error: result.reason });
        }
      });
      if (succeeded.length > 0) {
        const succeededKeys = new Set(succeeded.map(rowKey));
        removeFromList((f) => succeededKeys.has(rowKey(f)));
        toast.success(
          failedFileDoneMessage(action, succeeded.length),
          { duration: 4000 },
        );
      }
      if (failed.length > 0) {
        toast.error(
          failedFileErrorTitle(action, failed.length === 1 ? "1 file" : `${failed.length} files`),
        );
      }
      setBulkBusy(false);
      setExcludeAllOpen(false);
    },
    [failedFiles, removeFromList],
  );

  // Dismiss is remembered in Rust: a dismissed file stays quiet however long
  // it keeps failing, and across restarts; the dialog only returns when a
  // file the user has not seen reaches the threshold. Retry, Skip and
  // Exclude forget the dismissal. The atom is cleared first so the dialog
  // closes at once; a failed write only means it may return next cycle.
  const handleDismiss = useCallback(() => {
    const files = (failedFiles ?? []).map(({ label, path }) => ({
      label,
      path,
    }));
    setFailedFiles(null);
    if (files.length === 0) return;
    invoke("sp_dismiss_failed_files", { files }).catch((err: unknown) =>
      console.warn("Failed to record dismissed sync issues:", err),
    );
  }, [failedFiles, setFailedFiles]);

  const count = failedFiles?.length ?? 0;
  const showBulkActions = count >= 2;

  return (
    <>
      <Dialog
        // Hide this dialog while the "Exclude all" confirm is up so the two
        // don't stack. Setting `open` to false programmatically does NOT fire
        // Radix's `onOpenChange`, so `handleDismiss` is not called and the
        // failed-files list survives — it reappears when the confirm closes.
        open={open && !excludeAllOpen}
        onClose={handleDismiss}
        title={count === 1 ? "1 file couldn't be synced" : `${count} files couldn't be synced`}
        layer="gate"
        size="xl"
        description={
          "Try again, skip until the app restarts, or leave a file out of syncing for good."
        }
        footer={
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={handleDismiss}
          >
            Dismiss
          </Button>
        }
      >
        {showBulkActions && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3">
            <span className="text-body-04 text-drive-text-muted">
              All {count} files
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="mini"
                onClick={() => runBulk("retry")}
                title="Files that can't be decrypted are left out. Retrying them has no effect."
                disabled={bulkBusy}
              >
                Retry all
              </Button>
              <Button
                variant="secondary"
                size="mini"
                onClick={() => runBulk("skip")}
                disabled={bulkBusy}
              >
                Skip all
              </Button>
              <Button
                variant="destructiveSoft"
                size="mini"
                onClick={() => setExcludeAllOpen(true)}
                disabled={bulkBusy}
              >
                Exclude all
              </Button>
            </div>
          </div>
        )}

        {/* File list. Cap inside the dialog so the card itself never has to
            scroll for the chrome — only the file list itself scrolls when
            there are many failures. */}
        <div className="max-h-[22rem] overflow-y-auto rounded-lg border border-drive-border bg-drive-surface">
          {failedFiles?.map((file, idx) => (
            <FileRow
              key={rowKey(file)}
              file={file}
              busy={inFlight.has(rowKey(file))}
              onAction={runAction}
              isLast={idx === count - 1}
            />
          ))}
        </div>
      </Dialog>

      <ConfirmDialog
        open={excludeAllOpen}
        onOpenChange={(open) => !open && setExcludeAllOpen(false)}
        variant="danger"
        title={`Exclude ${count} ${count === 1 ? "file" : "files"} from sync?`}
        description="They stay on this computer but are no longer synced. You can undo this in Settings, Synced folders."
        confirmText="Exclude all"
        cancelText="Cancel"
        onConfirm={() => runBulk("exclude")}
        isLoading={bulkBusy}
      />
    </>
  );
}

interface FileRowProps {
  file: FailedFileInfo;
  busy: boolean;
  onAction: (file: FailedFileInfo, action: Action) => void;
  isLast: boolean;
}

function FileRow({ file, busy, onAction, isLast }: FileRowProps) {
  // The drive as the lists name it; its label is an internal key.
  const driveName = useAtomValue(driveStatusesAtom).get(file.label)?.folderName;
  const { fileFormat } = getFilePartsFromFileName(file.fileName);
  const fileType = getFileTypeFromExtension(fileFormat || null) ?? undefined;
  const { icon: Icon, color } = getFileIcon(fileType, false);

  return (
    <div
      className={cn(
        "flex items-center gap-3 px-3 py-3 transition-opacity",
        !isLast && "border-b border-drive-border",
        busy && "opacity-60",
      )}
    >
      <Icon className={cn("size-5 shrink-0", color)} />

      <div className="flex-1 min-w-0">
        <MiddleTruncatedName
          name={file.fileName}
          className="text-body-03 text-drive-text"
        />
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-body-04 text-drive-text-muted">
          <span className="truncate">{file.error || "Sync failed"}</span>
          {driveName ? (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0">{driveName}</span>
            </>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {/* Hidden, not disabled, for a quarantined or refused file: hcfs has
            stopped fetching it (or reports the refusal once per revision) and
            `sp_retry_file` cannot change that, so the button would clear the
            badge and promise a sync that never happens. */}
        {isRetryableFailedFile(file) && (
          <Button
            variant="secondary"
            size="mini"
            onClick={() => onAction(file, "retry")}
            disabled={busy}
          >
            Retry
          </Button>
        )}
        <Button
          variant="secondary"
          size="mini"
          onClick={() => onAction(file, "skip")}
          disabled={busy}
        >
          Skip
        </Button>
        <Button
          variant="destructiveSoft"
          size="mini"
          onClick={() => onAction(file, "exclude")}
          // Title is the only signal that Exclude is irreversible — bulk
          // exclude routes through ConfirmDialog, per-row does not.
          title="Leave this file out of syncing"
          disabled={busy}
        >
          Exclude
        </Button>
      </div>
    </div>
  );
}
