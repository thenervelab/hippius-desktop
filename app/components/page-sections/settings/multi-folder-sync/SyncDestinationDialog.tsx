"use client";

import React from "react";
import { Folder } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/utils/formatBytes";
import type { RemoteFolder } from "@/app/lib/types/sync-folder";

interface SyncDestinationDialogProps {
  open: boolean;
  folder: RemoteFolder | null;
  syncLocalPath: string;
  isSyncing: boolean;
  onClose: () => void;
  onSelectDestination: () => void;
  onStartSync: () => void;
}

export function SyncDestinationDialog({
  open,
  folder,
  syncLocalPath,
  isSyncing,
  onClose,
  onSelectDestination,
  onStartSync,
}: SyncDestinationDialogProps) {
  const handleClose = () => {
    if (isSyncing) return;
    onClose();
  };

  const facts = [
    folder?.deviceName && `From ${folder.deviceName}`,
    folder?.fileCount &&
      `${folder.fileCount.toLocaleString("en-US")} ${folder.fileCount === 1 ? "file" : "files"}`,
    folder?.totalBytes && formatBytes(folder.totalBytes),
  ].filter(Boolean);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={`Sync \u201c${folder?.folderName ?? ""}\u201d to this computer`}
      description="Choose where to keep it. Changes on either side stay in sync from then on."
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={handleClose} disabled={isSyncing}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="xs"
            onClick={onStartSync}
            disabled={!syncLocalPath || isSyncing}
            loading={isSyncing}
          >
            Start syncing
          </Button>
        </>
      }
    >
      <div className="flex min-h-[52px] items-center gap-2.5 rounded-lg border border-drive-border bg-drive-surface px-3 py-2">
        <Folder aria-hidden className="size-[18px] shrink-0 text-drive-accent-link" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 break-all text-body-03 text-drive-text">
          {syncLocalPath ? (
            `${syncLocalPath}/${folder?.folderName ?? ""}`
          ) : (
            <span className="text-drive-text-muted">No folder chosen</span>
          )}
        </span>
        <Button variant="secondary" size="mini" onClick={onSelectDestination} disabled={isSyncing}>
          {syncLocalPath ? "Change" : "Choose folder"}
        </Button>
      </div>
      {facts.length > 0 && (
        <p className="text-body-04 tabular-nums text-drive-text-muted">{facts.join(" \u00b7 ")}</p>
      )}
    </Dialog>
  );
}
