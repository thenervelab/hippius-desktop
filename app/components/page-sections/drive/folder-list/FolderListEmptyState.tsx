"use client";

import React from "react";
import { FolderSync } from "lucide-react";

import { Button } from "@/components/ui/button";
import PanelState from "@/components/ui/PanelState";

import { SYNC_FOLDER_LABEL } from "../uploadActions";

/**
 * What the folder list shows before there is a single folder.
 *
 * The list rendered an empty card instead — a heading, a button in the
 * corner, and a blank panel under it — which says nothing about what the
 * page is for or what to do first. This is the whole of the Drive page on
 * a new account, so it is also the app's first impression.
 *
 * Syncing a folder is the only offer here. Uploading needs somewhere to
 * upload TO, so on an account with no folders at all it would open a
 * picker with nothing in it. On My Drive a folder dropped on the window
 * opens the same Sync a folder dialog (`OsDropHost`), so it says so there.
 */
const FolderListEmptyState: React.FC<{
  /** Settings lists only what is synced here, so it says that. */
  title?: string;
  onSyncFolder: () => void | Promise<void>;
  /** No plan / over capacity: Sync button disabled, no dialog on click. */
  disabled?: boolean;
  /** The page takes a folder dropped on the window as Sync a folder. */
  takesDrops?: boolean;
}> = ({ title = "No folders yet", onSyncFolder, disabled = false, takesDrops = false }) => (
  <PanelState
    icon={<FolderSync />}
    title={title}
    description={
      disabled
        ? "Your storage is full. Upgrade your plan to sync a folder."
        : `Choose a folder on this computer${takesDrops ? ", or drop one here" : ""}. Its files are encrypted here, then kept up to date on every device you sign in to.`
    }
  >
    <Button variant="primary" size="compact" onClick={onSyncFolder} disabled={disabled}>
      {SYNC_FOLDER_LABEL}
    </Button>
  </PanelState>
);

export default FolderListEmptyState;
