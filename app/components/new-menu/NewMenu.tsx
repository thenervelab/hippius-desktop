"use client";

import { useState, type ReactNode } from "react";
import { useSetAtom, useStore } from "jotai";
import { FolderPlus, FolderUp, Lock, RefreshCw, Upload } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import NewMenuCapture from "./NewMenuCapture";
import { AddLocalFolderDialog } from "@/components/page-sections/settings/AddLocalFolderDialog";
import { SYNC_FOLDER_LABEL } from "@/components/page-sections/drive/uploadActions";
import { triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  newFolderTargetAtom,
  pageContextActionsAtom,
} from "@/app/lib/global-atoms/contextMenuAtoms";
import { requestUploadDialog, requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import { useCreditCheck } from "@/app/lib/hooks/useCreditCheck";
import { cn } from "@/app/lib/utils";
import { lastInputWasPointer } from "@/lib/utils/input-modality";

/**
 * The "+ New" menu: a new folder, a folder synced from this computer, or an
 * upload of files or of a folder.
 *
 * With a folder open, all three go into it: they run what that page
 * registered in `pageContextActionsAtom`, as the right-click menu does. With
 * no folder open, or one this account may not add to, they ask where: New
 * folder through the shared dialog (`newFolderTargetAtom`), the uploads
 * through the upload picker (`requestUploadDialog`, `requestUploadPicker`):
 * every drive online or synced here, then a folder in it. No upload needs a
 * folder synced on this computer.
 *
 * Sync a folder opens the same dialog as the button in Your folders, from
 * any page, and refreshes every drive list once the folder is added.
 * `sync={false}` leaves it out where that button already sits beside the
 * menu.
 *
 * `variant="full"` (the sidebar's) groups the same items under CREATE and
 * UPLOAD, adds CAPTURE where this platform can capture, and ends on the
 * note that files are encrypted on this device. The default `compact` menu
 * is the same items, in the same order, alone.
 *
 * `children` is the button that opens it. The sidebar's "+ New" is the app's
 * one primary action.
 */
export default function NewMenu({
  children,
  align = "start",
  variant = "compact",
  sync = true,
  contentClassName,
  open,
  onOpenChange,
}: {
  children: ReactNode;
  align?: "start" | "center" | "end";
  variant?: "compact" | "full";
  sync?: boolean;
  contentClassName?: string;
  /** Set both to open the menu from outside, as the keyboard shortcut does. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const setNewFolderTarget = useSetAtom(newFolderTargetAtom);
  const refreshDriveLists = useSetAtom(triggerSyncPathRefreshAtom);
  const [syncOpen, setSyncOpen] = useState(false);
  const store = useStore();
  const { requireUploadRoom } = useCreditCheck();

  /**
   * The page's actions for the folder on screen. Read on choosing an item
   * rather than subscribed to, since a page registers them anew as it draws.
   */
  const openFolder = () => {
    const actions = store.get(pageContextActionsAtom);
    return actions?.newFolderTarget && !actions.readOnly ? actions : null;
  };

  const newFolder = () =>
    setNewFolderTarget(openFolder()?.newFolderTarget ?? { kind: "local" });

  const uploadFiles = () => {
    const here = openFolder();
    if (!here?.onUploadFile) {
      requestUploadDialog();
      return;
    }
    // No room: the page's own action does nothing, so say why instead.
    if (here.uploadsBlocked) {
      void requireUploadRoom("file-upload", true, here.newFolderTarget?.label);
      return;
    }
    here.onUploadFile();
  };

  const uploadFolder = async () => {
    const here = openFolder();
    if (here?.onUploadFolder) {
      if (here.uploadsBlocked) {
        await requireUploadRoom("folder-upload", true, here.newFolderTarget?.label);
        return;
      }
      here.onUploadFolder();
      return;
    }
    if (!(await requireUploadRoom("folder-upload"))) return;
    requestUploadPicker("folder");
  };

  const syncFolder = async () => {
    if (!(await requireUploadRoom("folder-sync"))) return;
    setSyncOpen(true);
  };

  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent
          align={align}
          sideOffset={6}
          // As in `ui/Menu`: closed with the mouse, it leaves no focus ring on
          // its button; Escape and Enter still hand the focus back.
          onCloseAutoFocus={(event) => {
            if (lastInputWasPointer()) event.preventDefault();
          }}
          className={cn(variant === "full" ? "w-[288px]" : "w-[220px]", contentClassName)}
        >
          {variant === "full" && <DropdownMenuLabel>Create</DropdownMenuLabel>}
          <DropdownMenuItem onSelect={newFolder}>
            <FolderPlus aria-hidden className="size-4 shrink-0" />
            New folder
          </DropdownMenuItem>
          {sync && (
            <DropdownMenuItem onSelect={() => void syncFolder()}>
              <RefreshCw aria-hidden className="size-4 shrink-0" />
              {SYNC_FOLDER_LABEL}
            </DropdownMenuItem>
          )}
          {variant === "full" && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Upload</DropdownMenuLabel>
            </>
          )}
          <DropdownMenuItem onSelect={uploadFiles}>
            <Upload aria-hidden className="size-4 shrink-0" />
            Upload files
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void uploadFolder()}>
            <FolderUp aria-hidden className="size-4 shrink-0" />
            Upload folder
          </DropdownMenuItem>
          {variant === "full" && (
            <>
              <NewMenuCapture />
              <DropdownMenuSeparator />
              <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 font-mono text-mono-group uppercase text-drive-text-subtle">
                <Lock aria-hidden className="size-3 shrink-0" strokeWidth={1.5} />
                Encrypted on your device before upload
              </p>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {sync && (
        <AddLocalFolderDialog
          open={syncOpen}
          onClose={() => setSyncOpen(false)}
          onSuccess={() => {
            setSyncOpen(false);
            refreshDriveLists((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
