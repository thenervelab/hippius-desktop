"use client";

import { useState, useCallback, useEffect } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { toast } from "sonner";
import { pendingConflictsAtom } from "@/lib/store/syncAtoms";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useStagedChanges } from "@/lib/hooks/useStagedChanges";
import StagedChangesDialog from "@/components/page-sections/drive/StagedChangesDialog";
import {
  reconcileResolutions,
  type ResolutionMap,
} from "@/components/page-sections/drive/stagedChangesLogic";
import Banner from "@/components/ui/Banner";
import { Button } from "@/components/ui/button";
import type { StagedChanges } from "@/lib/types/syncTypes";

/**
 * Renders one independent conflict banner per drive that has pending conflicts.
 * Conflict state is now keyed by drive label (see `pendingConflictsAtom`), so a
 * second drive's conflicts no longer overwrite the first's and resolving one
 * drive leaves the others' banners intact (upstream F16).
 */
export default function ConflictsBanner() {
  const pendingConflicts = useAtomValue(pendingConflictsAtom);
  if (pendingConflicts.size === 0) return null;
  return (
    <>
      {Array.from(pendingConflicts.entries()).map(([label, staged]) => (
        <ConflictBannerRow key={label} label={label} staged={staged} />
      ))}
    </>
  );
}

/** "2 file conflicts in “Work”", or "... found" while the drive's name is not known. */
export function conflictBannerTitle(count: number, driveName?: string): string {
  const files = `${count} file conflict${count !== 1 ? "s" : ""}`;
  return driveName ? `${files} in \u201c${driveName}\u201d` : `${files} found`;
}

/**
 * A single drive's conflict banner. Every action (review, resolve, dismiss) is
 * scoped to `label` so it only touches this drive's review state.
 *
 * Note: there is intentionally NO cancel-on-unmount here (upstream F16/F42).
 * `cancel_review` arms a per-drive cooldown that suppresses fresh conflict
 * dialogs, and a row cannot distinguish "the engine resolved this entry"
 * (completed/error/timeout removed it) from "the user navigated away" — firing
 * it on every unmount would re-arm that cooldown after a normal resolution.
 * Explicit dismiss/resolve cancels this drive's review directly; navigate-away
 * is covered by the engine's 5-minute REVIEW_MODE_TIMEOUT.
 */
function ConflictBannerRow({
  label,
  staged,
}: {
  label: string;
  staged: StagedChanges;
}) {
  const setPendingConflicts = useSetAtom(pendingConflictsAtom);
  // Several drives can each have a banner, so each says which drive it is.
  const driveName = useAtomValue(driveStatusesAtom).get(label)?.folderName;
  const [dialogOpen, setDialogOpen] = useState(false);
  // Resolutions live HERE, not in the dialog. The engine re-emits
  // `hcfs_conflicts_pending` (a fresh `staged` object) on every re-stage while
  // review mode is armed, and the dialog used to wipe its own state on that
  // identity change — silently discarding an in-progress review. Owning them
  // one level up also means closing the dialog, or a sync that never started,
  // doesn't cost the user their choices.
  const [resolutions, setResolutions] = useState<ResolutionMap>({});
  const { syncWithResolutions, cancelReview, isSyncing } =
    useStagedChanges(label);

  // Keep picks whose conflict the engine still reports; drop the rest so a
  // stale file_id can never be submitted.
  useEffect(() => {
    setResolutions((prev) => reconcileResolutions(prev, staged.conflicts));
  }, [staged]);

  const dropSelf = useCallback(() => {
    setPendingConflicts((prev) => {
      if (!prev.has(label)) return prev;
      const next = new Map(prev);
      next.delete(label);
      return next;
    });
  }, [setPendingConflicts, label]);

  const handleDismiss = useCallback(async () => {
    await cancelReview();
    dropSelf();
  }, [cancelReview, dropSelf]);

  const handleSync = useCallback(async () => {
    // Close immediately and hand progress off to the sidebar sync widget.
    // `sync_with_conflict_resolutions` runs the ENTIRE cycle inline — on a
    // large plan that is minutes of a modal spinner with Cancel disabled,
    // which users read as a hung button. The dialog's job (collecting
    // resolutions) is done the moment it's submitted.
    setDialogOpen(false);

    const result = await syncWithResolutions(resolutions);
    if (result.ok) {
      dropSelf();
      setResolutions({});
      return;
    }

    // The sync never started or failed outright. Keep the banner so the user
    // can reopen — `resolutions` is still here, so their choices are intact.
    // (On a genuine engine failure Rust also emits `hcfs_sync_error`, which
    // drops this row via ConflictEventListener; the engine then re-detects the
    // conflicts on the next cycle and raises a fresh banner.)
    if (result.syncInProgress) {
      toast.warning("This drive is already syncing", {
        description:
          "Your choices are kept. Open Review and press Sync now again in a moment.",
        duration: 8000,
      });
    } else {
      toast.error("Couldn't apply your choices", {
        description: result.message,
        duration: 8000,
      });
    }
  }, [syncWithResolutions, dropSelf, resolutions]);

  const conflictCount = staged.conflicts.length;

  return (
    <>
      <Banner
        tone="warning"
        title={conflictBannerTitle(conflictCount, driveName)}
        actions={
          <Button variant="primary" size="xs" onClick={() => setDialogOpen(true)}>
            Review
          </Button>
        }
        onDismiss={handleDismiss}
        dismissLabel="Dismiss and go on syncing"
      >
        Syncing waits for your answer.
      </Banner>

      <StagedChangesDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        stagedChanges={staged}
        isSyncing={isSyncing}
        resolutions={resolutions}
        onResolutionsChange={setResolutions}
        onSync={handleSync}
        onCancel={() => setDialogOpen(false)}
        driveName={driveName}
      />
    </>
  );
}
