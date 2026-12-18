"use client";

import { isUploadBlocked } from "@/app/components/page-sections/drive/uploadRoomState";
import { useInvokeQuery } from "@/app/lib/hooks/api/useInvokeQuery";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";

import { pickIndexerBannerError } from "../driveIndexerStatus";

/** Whether the drive on screen has room for an upload, and who to ask. */
export function useDriveUploadRoom({
  driveStatsError,
  uploadsGoToSharedDrive,
}: {
  driveStatsError: unknown;
  uploadsGoToSharedDrive: boolean;
}) {
  // Live credit-eligibility check for the "file-upload" action. Drives
  // the no-credits variant of FilesNoEntriesFound shown when the user's
  // sync folder is empty AND they can't afford to upload anything.
  // Action enum mirrors Rust's `BillableAction` (see
  // `src-tauri/src/billing/eligibility.rs`). We refetch on window focus
  // so a top-up in another window flips the gate without a manual refresh.
  const { data: fileUploadEligibility } = useInvokeQuery<{
    eligible: boolean;
  }>({
    command: "check_action_eligibility",
    queryKey: (addr) => ["drive-storage-eligibility", "file-upload", addr],
    params: (addr) => ({ accountId: addr, action: "file-upload" }),
    options: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
  });
  // `check_action_eligibility` answers Drive actions from the plan's
  // storage allowance now, not from a credit balance. Overview is the
  // proactive UI gate for access-key / no-plan and at-or-over capacity:
  // `/can_upload` fail-opens and is polled with 0 bytes, so it alone
  // left Folder/File/Sync looking live on a no-plan account.
  const { data: storageOverview, error: storageOverviewError } =
    useStorageOverview();
  const indexerBannerError = pickIndexerBannerError(
    driveStatsError,
    storageOverviewError,
  );
  // This account's OWN plan has no room. Says nothing about a drive shared
  // with it, which its owner pays for: see `isStorageFull` below.
  const ownStorageFull = isUploadBlocked(
    storageOverview,
    fileUploadEligibility?.eligible === false,
  );
  const { requireUploadRoom } = useCreditCheck();
  const isStorageFull = !uploadsGoToSharedDrive && ownStorageFull;

  return { isStorageFull, requireUploadRoom, indexerBannerError };
}

export type DriveUploadRoom = ReturnType<typeof useDriveUploadRoom>;
