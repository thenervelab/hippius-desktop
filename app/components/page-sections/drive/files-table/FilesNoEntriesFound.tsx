import React, { useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { getUploadBlockReason } from "@/app/components/page-sections/drive/uploadRoomState";
import {
  NO_PLAN_RETENTION_DAYS,
  planEndedLine,
} from "@/app/components/page-sections/drive/service-status/driveStatusBannerState";
import PlainState from "../PlainState";

// Custom events for communicating with AddButton
const HIPPIUS_OPEN_MODAL_EVENT = "hippius:open-modal";

interface FilesNoEntriesFoundProps {
  isSyncPathConfigured?: boolean;
  isCheckingSyncPath?: boolean;
  /** When true (and sync is already configured), shows the out-of-storage
   *  variant instead of the upload CTA. Sync-setup CTA still wins when
   *  the sync path itself isn't configured yet. */
  isStorageFull?: boolean;
  /** Browsing a remote (server-only) folder. Remote folders cannot be
   *  uploaded into from the desktop yet, so the empty state renders as a
   *  plain "folder is empty" notice — no upload button, no drop target. */
  isRemoteView?: boolean;
  onStartSyncing?: () => void;
  /** This folder's own Upload folder (the New menu's), offered beside Upload files when set. */
  onUploadFolder?: () => void;
}

const FilesNoEntriesFound: React.FC<FilesNoEntriesFoundProps> = ({
  isSyncPathConfigured = true,
  isCheckingSyncPath = false,
  isStorageFull = false,
  isRemoteView = false,
  onStartSyncing,
  onUploadFolder,
}) => {
  const router = useRouter();
  const { data: overview } = useStorageOverview();
  const blockReason = getUploadBlockReason(overview);
  // Show the out-of-storage variant whenever the plan has no room left,
  // regardless of sync-folder state — with nowhere to put a file nothing
  // else is actionable, so this CTA wins over upload and start-syncing.
  const showStorageFullVariant = isStorageFull;
  const isNoPlan = blockReason === "no-plan" || overview?.source === "none";
  // A paid plan ended and the account is past the free storage: on the clock.
  const isOverFree = overview?.source === "free" && Boolean(overview?.overDisplay);
  const handlePrimaryClick = useCallback(() => {
    // Out of room, so send the user to the plans page. Checked FIRST so
    // the button copy matches the click destination even when sync isn't
    // configured yet.
    if (showStorageFullVariant) {
      router.push(BILLING_ROUTE);
      return;
    }

    if (!isSyncPathConfigured) {
      onStartSyncing?.();
      return;
    }

    if (typeof window !== "undefined") {
      const event = new CustomEvent(HIPPIUS_OPEN_MODAL_EVENT, {
        bubbles: true,
        detail: { source: "no-entries-button" },
      });
      window.dispatchEvent(event);
    }
  }, [isSyncPathConfigured, showStorageFullVariant, router, onStartSyncing]);

  if (isRemoteView) {
    return (
      <PlainState
        title="This folder is empty"
        note="Files added to this folder from your other devices will appear here."
      />
    );
  }

  const title = showStorageFullVariant
    ? isNoPlan
      ? "You don't have a subscription plan"
      : isOverFree
        ? "You're over your free storage"
        : "You've used all the storage in your plan"
    : "This folder is empty";

  // Match Overview / Drive banners: no-plan and over the free storage carry
  // the 30-day deletion clock; a full plan only pauses uploads.
  const description = showStorageFullVariant
    ? isNoPlan
      ? `Your account has no storage. Files you have already uploaded are permanently deleted after ${NO_PLAN_RETENTION_DAYS} days without a plan, and nothing new can be uploaded until you subscribe.`
      : isOverFree
        ? `Uploads are paused. ${planEndedLine()}`
        : "Uploads are paused, your files stay available. Upgrade or free up space."
    : !isSyncPathConfigured
      ? "Choose a sync folder before uploading."
      : onUploadFolder
        ? "Upload files or a folder to get started."
        : "Upload files to get started.";

  const buttonText = showStorageFullVariant
    ? isNoPlan
      ? "Subscribe"
      : "Upgrade"
    : !isSyncPathConfigured
      ? "Start syncing"
      : "Upload files";

  // Upload folder sits beside Upload files only where uploading is what
  // this state offers: not out of room, not before a sync folder is set up.
  const offerFolder = Boolean(onUploadFolder) && !showStorageFullVariant && isSyncPathConfigured;

  const primary = (
    <Button
      variant={showStorageFullVariant ? "primary" : "secondary"}
      size="xs"
      loading={isCheckingSyncPath}
      onClick={handlePrimaryClick}
    >
      {buttonText}
    </Button>
  );

  return (
    <PlainState
      title={title}
      note={description}
      action={
        offerFolder ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {primary}
            <Button variant="secondary" size="xs" onClick={onUploadFolder}>
              Upload folder
            </Button>
          </div>
        ) : (
          primary
        )
      }
    />
  );
};

export default FilesNoEntriesFound;
