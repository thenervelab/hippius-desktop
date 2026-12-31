"use client";

// "Review Changes" dialog — surfaces the sync engine's staged plan (uploads,
// downloads, local/remote deletes) and, when present, conflicts the user must
// resolve before the cycle proceeds.
//
// Chrome is the shared `Dialog` (title, close button, buttons at the foot), so
// light/dark theming, padding and the close-on-outside-click semantics match
// every other dialog in the app. The
// bulk resolver is the shared `SegmentedControl` — the app's canonical
// pick-one-of-N control — and each conflict's resolver is the shared
// `Select`, so the controls read as first-class app UI.
//
// Layout note: conflicts lead. They are the only part of the plan that needs a
// decision, and burying them under a flat list of every upload/download/delete
// (63 delete rows in the report that prompted this) meant users scrolled past
// the actionable section to reach it. The informational sections are collapsed
// behind disclosure rows carrying their counts.
//
// This component owns no resolution state. `resolutions` is lifted to the
// caller so a closed-and-reopened dialog — or a failed sync — does not discard
// an in-progress review. See `ConflictsBanner`.

import { FC, useMemo, useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import { Select } from "@/components/ui/select/Select";
import SegmentedControl from "@/components/ui/SegmentedControl";
import { Icons } from "@/components/ui";
import { cn } from "@/lib/utils";
import type {
  StagedChanges,
  StagedConflict,
  ConflictResolution,
} from "@/lib/types/syncTypes";
import {
  applyToAll,
  areAllConflictsResolved,
  deriveBulkSelection,
  describeStagedPath,
  isEntirelyDeferred,
  type ResolutionMap,
} from "./stagedChangesLogic";

interface StagedChangesDialogProps {
  open: boolean;
  onClose: () => void;
  stagedChanges: StagedChanges | null;
  isSyncing: boolean;
  /** Controlled resolution map, owned by the caller. */
  resolutions: ResolutionMap;
  onResolutionsChange: (next: ResolutionMap) => void;
  onSync: () => void;
  onCancel: () => void;
  /** The drive's name, so a review says which drive it is about. */
  driveName?: string;
}

const CONFLICT_TYPE_LABELS: Record<string, string> = {
  modify_modify: "Changed here and online",
  modify_delete: "Changed here, deleted online",
  delete_modify: "Deleted here, changed online",
  create_create: "Added here and online",
};

const RESOLUTION_OPTIONS: { value: ConflictResolution; label: string }[] = [
  { value: "keep_local", label: "Keep local" },
  { value: "accept_remote", label: "Keep online" },
  { value: "keep_both", label: "Keep both" },
  // "Skip for now" (not "Skip"): the verb DEFERS the conflict — the engine
  // re-detects it next cycle and the banner returns. Users read a bare
  // "Skip" as "make this go away", then report the returning banner as a bug.
  { value: "skip", label: "Skip for now" },
];

/** The dialog's one line about conflicts, naming the drive when it is known. */
export function conflictLine(count: number, driveName?: string): string {
  const where = driveName ? ` in \u201c${driveName}\u201d` : "";
  return count === 1
    ? `One file${where} changed in two places. Choose which version to keep, then sync.`
    : `${count} files${where} changed in two places. Choose which versions to keep, then sync.`;
}

const StagedChangesDialog: FC<StagedChangesDialogProps> = ({
  open,
  onClose,
  stagedChanges,
  isSyncing,
  resolutions,
  onResolutionsChange,
  onSync,
  onCancel,
  driveName,
}) => {
  const conflicts = useMemo(
    () => stagedChanges?.conflicts ?? [],
    [stagedChanges],
  );

  const handleResolutionChange = (
    fileId: string,
    resolution: ConflictResolution,
  ) => {
    onResolutionsChange({ ...resolutions, [fileId]: resolution });
  };

  // User explicitly cancelled — calls cancel_review to resume auto-sync. Also
  // the Dialog close (X / Escape / click-outside) target.
  const handleCancel = () => {
    onCancel();
    onClose();
  };

  const hasConflicts = conflicts.length > 0;
  const conflictCount = conflicts.length;
  const unchangedCount = stagedChanges?.unchanged_count ?? 0;

  // Derived, never stored: the bulk control and the per-row selects read the
  // same map, so the highlight cannot disagree with the rows.
  const bulkSelection = deriveBulkSelection(resolutions, conflicts);
  const allConflictsResolved = areAllConflictsResolved(resolutions, conflicts);
  const entirelyDeferred = isEntirelyDeferred(resolutions, conflicts);

  const totalOperations = stagedChanges
    ? stagedChanges.uploads.length +
      stagedChanges.downloads.length +
      stagedChanges.local_deletes.length +
      stagedChanges.remote_deletes.length +
      conflictCount
    : 0;

  const syncDisabled =
    isSyncing ||
    !stagedChanges ||
    totalOperations === 0 ||
    (hasConflicts && !allConflictsResolved);

  return (
    <Dialog
      open={open}
      onClose={handleCancel}
      title="Review changes"
      layer="gate"
      size="xl"
      description={
        stagedChanges && totalOperations > 0
          ? hasConflicts
            ? conflictLine(conflictCount, driveName)
            : "This is what the next sync does."
          : undefined
      }
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={handleCancel}
            disabled={isSyncing}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="xs"
            onClick={onSync}
            loading={isSyncing}
            disabled={syncDisabled}
          >
            {isSyncing ? "Starting..." : "Sync now"}
          </Button>
        </>
      }
    >
      {!stagedChanges ? (
        <div className="flex items-center justify-center gap-2 py-10 text-body-03 text-drive-text-muted">
          <Loader2 aria-hidden className="size-4 animate-spin" />
          Loading changes...
        </div>
      ) : totalOperations === 0 ? (
        <div className="py-8 text-center">
          <p className="text-body-03 text-drive-text">Everything is in sync.</p>
          <p className="mt-1 text-body-04 text-drive-text-muted">
            {unchangedCount} file{unchangedCount !== 1 ? "s" : ""} unchanged
          </p>
        </div>
      ) : (
        <>
          {/* The plan scrolls inside the dialog so the footer buttons below
              stay reachable. It runs to the card's edge and pads itself by as
              much, so the rows line up with the title and the scrollbar is
              beside them, not over them. */}
          <div className="-mx-3 flex max-h-[420px] flex-col gap-2 overflow-y-auto px-3">
            {hasConflicts && (
              <div>
                {/* Bulk resolver, only when there is more than one file:
                    with one, the row's own choice is the same control. It is
                    led by "All N files", like the failed files dialog, so it
                    does not read as four unexplained buttons. `value` is
                    derived from the rows, so it shows no active segment while
                    they disagree instead of asserting a selection that isn't
                    real. */}
                {conflictCount > 1 && (
                  <div className="mb-2 flex items-center gap-3">
                    <span className="shrink-0 pl-3 text-body-04 text-drive-text-muted">
                      All {conflictCount} files
                    </span>
                    <div className="min-w-0 flex-1">
                      <SegmentedControl
                        ariaLabel={`Apply one resolution to all ${conflictCount} conflicts`}
                        fullWidth
                        showActiveIndicator={false}
                        options={RESOLUTION_OPTIONS}
                        value={bulkSelection}
                        onChange={(resolution) =>
                          onResolutionsChange(applyToAll(conflicts, resolution))
                        }
                        disabled={isSyncing}
                      />
                    </div>
                  </div>
                )}

                <div className="divide-y divide-drive-border overflow-hidden rounded-lg border border-drive-border bg-drive-surface">
                  {conflicts.map((conflict) => (
                    <ConflictRow
                      key={conflict.file_id}
                      conflict={conflict}
                      resolution={resolutions[conflict.file_id]}
                      disabled={isSyncing}
                      onResolutionChange={(r) =>
                        handleResolutionChange(conflict.file_id, r)
                      }
                    />
                  ))}
                </div>

                {entirelyDeferred && (
                  <p className="mt-2 text-body-04 text-drive-banner-warning-text">
                    With every file on Skip for now, none will be resolved. The
                    rest still syncs, and these files come back on the next check.
                  </p>
                )}
              </div>
            )}

            <PlanSection
              title="Upload"
              icon="upload"
              files={stagedChanges.uploads}
              color="text-drive-icon"
            />
            <PlanSection
              title="Download"
              icon="download"
              files={stagedChanges.downloads}
              color="text-drive-icon"
            />
            <PlanSection
              title="Delete from this computer"
              icon="delete"
              files={stagedChanges.local_deletes}
              color="text-drive-danger"
              destructive
            />
            <PlanSection
              title="Delete online"
              icon="delete"
              files={stagedChanges.remote_deletes}
              color="text-drive-danger"
              destructive
            />
          </div>
        </>
      )}
    </Dialog>
  );
};

// --- Sub-components ---

/**
 * One informational part of the plan, collapsed by default.
 *
 * These sections are context, not decisions — but a build directory can put
 * dozens of rows in each, which is what pushed the conflicts off-screen. The
 * count is visible without expanding, and destructive sections carry a warning
 * edge so "63 files will be deleted from the server" is legible at a glance.
 */
function PlanSection({
  title,
  icon,
  files,
  color,
  destructive = false,
}: {
  title: string;
  icon: "upload" | "download" | "delete";
  files: { file_id: string; path: string }[];
  color: string;
  destructive?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  if (files.length === 0) return null;

  const IconComponent =
    icon === "upload"
      ? Icons.DocumentUpload
      : icon === "download"
        ? Icons.DocumentDownload
        : Icons.Trash;

  return (
    <div
      className={cn(
        "shrink-0 overflow-hidden rounded-lg border bg-drive-surface",
        destructive ? "border-drive-danger/30" : "border-drive-border",
      )}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-drive-row-unread focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drive-accent/40"
      >
        <ChevronRight
          className={cn(
            "size-4 shrink-0 text-drive-icon transition-transform duration-200",
            expanded && "rotate-90",
          )}
        />
        <IconComponent className={cn("size-4 shrink-0", color)} />
        <span className="min-w-0 flex-1 text-body-03 text-drive-text">{title}</span>
        <span className="shrink-0 text-body-04 tabular-nums text-drive-text-muted">
          {files.length} {files.length === 1 ? "file" : "files"}
        </span>
      </button>

      {expanded && (
        <ul className="border-t border-drive-border py-1">
          {files.map((f) => (
            <li
              key={f.file_id}
              className="flex items-center gap-2 px-3 py-1.5 text-body-04 text-drive-text"
            >
              <Icons.Document className="size-4 shrink-0 text-drive-icon" />
              <StagedPath path={f.path} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Render a staged path, or say so when the engine could not name the file.
 *
 * The engine falls back to a hex `FileId` for files no local side-table knows
 * (see `SyncState::display_path`). Printing that in the filename column made a
 * hash look like a filename — worst of all in "Delete from Server", where the
 * user is being asked to approve the deletion.
 */
function StagedPath({ path }: { path: string }) {
  const described = describeStagedPath(path);

  if (described.kind === "path") {
    return <span className="block truncate" title={described.value}>{described.value}</span>;
  }

  return (
    <span className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 text-drive-text-muted">
        Unknown file
      </span>
      <span
        className="truncate font-geist-mono text-xs text-drive-text-subtle"
        title={`This computer has no name for this file. Its id: ${described.hash}`}
      >
        {described.hash.slice(0, 12)}…
      </span>
    </span>
  );
}

function ConflictRow({
  conflict,
  resolution,
  disabled,
  onResolutionChange,
}: {
  conflict: StagedConflict;
  resolution: ConflictResolution | undefined;
  disabled: boolean;
  onResolutionChange: (r: ConflictResolution) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 pl-3 pr-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-body-03 text-drive-text">
          <StagedPath path={conflict.path} />
        </p>
        <p className="text-body-04 text-drive-text-muted">
          {CONFLICT_TYPE_LABELS[conflict.conflict_type] ||
            conflict.conflict_type}
        </p>
      </div>
      <Select
        ariaLabel={`Which version of ${conflict.path} to keep`}
        options={RESOLUTION_OPTIONS}
        value={resolution ?? ""}
        onValueChange={(v) => onResolutionChange(v as ConflictResolution)}
        placeholder="Choose"
        size="compact"
        className="w-[140px] shrink-0"
        disabled={disabled}
      />
    </div>
  );
}

export default StagedChangesDialog;
