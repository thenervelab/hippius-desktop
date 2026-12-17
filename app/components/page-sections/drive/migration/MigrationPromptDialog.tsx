"use client";

import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Folder } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/utils/formatBytes";

export interface MigrationPromptDialogProps {
  open: boolean;
  onMigrate: (syncPath: string) => void;
  onSkip: () => void;
  fileCount: number;
  totalSize: number;
}

const MigrationPromptDialog: React.FC<MigrationPromptDialogProps> = ({
  open,
  onMigrate,
  onSkip,
  fileCount,
  totalSize,
}) => {
  const [syncPath, setSyncPath] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    invoke<string>("get_default_migration_path")
      .then(setSyncPath)
      .catch(() => setSyncPath(""));
  }, [open]);

  const handleBrowse = async () => {
    const selected = await openDialog({
      directory: true,
      title: "Choose migration folder",
      defaultPath: syncPath || undefined,
    });
    if (selected) {
      setSyncPath(selected);
    }
  };

  return (
    // Migration is a required decision, so there is no silent dismiss: the
    // close button, a click outside and Escape all go to onSkip, which asks
    // for the word DELETE instead of closing outright.
    <Dialog
      open={open}
      onClose={onSkip}
      title="Move your files to Hippius Drive"
      layer="gate"
      description="Your files are still on our older storage. Move them to see them in Hippius Drive. New uploads wait until the move is done."
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={onSkip}>
            Start without them
          </Button>
          <Button variant="primary" size="xs" onClick={() => onMigrate(syncPath)} disabled={!syncPath}>
            Move my files
          </Button>
        </>
      }
    >
      <dl className="divide-y divide-drive-border rounded-lg border border-drive-border bg-drive-surface text-body-03">
        <div className="flex items-center justify-between gap-4 px-3 py-2.5">
          <dt className="text-drive-text-muted">Files</dt>
          <dd className="tabular-nums text-drive-text">
            {fileCount.toLocaleString()} {fileCount === 1 ? "file" : "files"}, {formatBytes(totalSize)}
          </dd>
        </div>
        <div className="flex items-center gap-3 py-1.5 pl-3 pr-1.5">
          <dt className="shrink-0 text-drive-text-muted">Save to</dt>
          <dd className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <Folder aria-hidden className="size-4 shrink-0 text-drive-icon" />
            <span className="truncate text-drive-text" title={syncPath}>
              {syncPath || "Loading..."}
            </span>
            <Button variant="secondary" size="mini" className="shrink-0" onClick={handleBrowse}>
              Change
            </Button>
          </dd>
        </div>
      </dl>
    </Dialog>
  );
};

export default MigrationPromptDialog;
