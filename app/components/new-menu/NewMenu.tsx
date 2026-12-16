"use client";

import { useState, type ReactNode } from "react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { FolderPlus, FolderUp, Lock, Upload } from "lucide-react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import NewMenuCapture from "./NewMenuCapture";
import FolderUploadDialog from "@/components/page-sections/drive/FolderUploadDialog";
import {
  newFolderTargetAtom,
  pageContextActionsAtom,
} from "@/app/lib/global-atoms/contextMenuAtoms";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { requestUploadDialog } from "@/app/lib/drive/uploadDialogRequest";
import { useCreditCheck } from "@/app/lib/hooks/useCreditCheck";
import { cn } from "@/app/lib/utils";

const NO_DRIVE_TO_UPLOAD_TO =
  "Set up a sync folder in Settings → Sync & Storage before uploading.";

const ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[14px] font-medium leading-[18px] tracking-[-0.28px] text-drive-text-menu outline-none transition-colors hover:bg-drive-method-hover focus:bg-drive-method-hover";

/**
 * The "+ New" menu: a new folder, or an upload of files or of a folder.
 *
 * With a folder open, all three go into it: they run what that page
 * registered in `pageContextActionsAtom`, as the right-click menu does. With
 * no folder open, or one this account may not add to, they ask which drive:
 * New folder through the shared dialog (`newFolderTargetAtom`), Upload files
 * through the mounted upload host (`requestUploadDialog`), and Upload folder
 * through `FolderUploadDialog`, after its checks.
 *
 * `variant="full"` (the sidebar's) groups the same items under CREATE and
 * UPLOAD, adds CAPTURE where this platform can capture, and ends on the
 * note that files are encrypted on this device. The default `compact` menu
 * (the top bar's) is the three items alone.
 *
 * `children` is the button that opens it. Shared by the sidebar's and the
 * top bar's "+ New".
 */
export default function NewMenu({
  children,
  align = "start",
  variant = "compact",
  contentClassName,
}: {
  children: ReactNode;
  align?: "start" | "center" | "end";
  variant?: "compact" | "full";
  contentClassName?: string;
}) {
  const setNewFolderTarget = useSetAtom(newFolderTargetAtom);
  const store = useStore();
  const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
  const { requireUploadRoom } = useCreditCheck();
  const [folderUploadOpen, setFolderUploadOpen] = useState(false);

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
    if (!hasConfiguredDrives) {
      toast.warning(NO_DRIVE_TO_UPLOAD_TO);
      return;
    }
    setFolderUploadOpen(true);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent
          align={align}
          sideOffset={6}
          className={cn(
            variant === "full" ? "w-[288px]" : "w-[220px]",
            "rounded-xl border-drive-border bg-drive-overlay p-1.5 shadow-popover",
            contentClassName,
          )}
        >
          {variant === "full" && <DropdownMenuLabel>Create</DropdownMenuLabel>}
          <DropdownMenuItem
            className={ITEM_CLASS}
            onSelect={newFolder}
          >
            <FolderPlus aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
            New folder
          </DropdownMenuItem>
          {variant === "full" && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Upload</DropdownMenuLabel>
            </>
          )}
          <DropdownMenuItem className={ITEM_CLASS} onSelect={uploadFiles}>
            <Upload aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
            Upload files
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM_CLASS} onSelect={() => void uploadFolder()}>
            <FolderUp aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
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

      <FolderUploadDialog
        open={folderUploadOpen}
        onClose={() => setFolderUploadOpen(false)}
      />
    </>
  );
}
