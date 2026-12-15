"use client";

import { useState, type ReactNode } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { FolderPlus, FolderUp, Upload } from "lucide-react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import FolderUploadDialog from "@/components/page-sections/drive/FolderUploadDialog";
import { newFolderTargetAtom } from "@/app/lib/global-atoms/contextMenuAtoms";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { requestUploadDialog } from "@/app/lib/drive/uploadDialogRequest";
import { useCreditCheck } from "@/app/lib/hooks/useCreditCheck";
import { cn } from "@/app/lib/utils";

const NO_DRIVE_TO_UPLOAD_TO =
  "Set up a sync folder in Settings → Sync & Storage before uploading.";

const ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[14px] font-medium leading-[18px] tracking-[-0.28px] text-drive-text-menu outline-none transition-colors hover:bg-drive-row-active focus:bg-drive-row-active";

/**
 * The "+ New" menu: a new folder, or an upload of files or of a folder.
 *
 * It only opens what the app already has. New folder sets the shared
 * `newFolderTargetAtom` (the dialog asks which drive), Upload files asks the
 * mounted upload host (`requestUploadDialog`), and Upload folder runs the
 * same checks as the Drive page's button before opening `FolderUploadDialog`.
 *
 * `children` is the button that opens it. Shared by the sidebar's and the
 * top bar's "+ New".
 */
export default function NewMenu({
  children,
  align = "start",
  contentClassName,
}: {
  children: ReactNode;
  align?: "start" | "center" | "end";
  contentClassName?: string;
}) {
  const setNewFolderTarget = useSetAtom(newFolderTargetAtom);
  const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
  const { requireUploadRoom } = useCreditCheck();
  const [folderUploadOpen, setFolderUploadOpen] = useState(false);

  const openFolderUpload = async () => {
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
            "w-[220px] rounded-xl border-drive-border bg-drive-overlay p-1.5 shadow-popover",
            contentClassName,
          )}
        >
          <DropdownMenuItem
            className={ITEM_CLASS}
            onSelect={() => setNewFolderTarget({ kind: "local" })}
          >
            <FolderPlus aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
            New folder
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM_CLASS} onSelect={() => requestUploadDialog()}>
            <Upload aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
            Upload files
          </DropdownMenuItem>
          <DropdownMenuItem className={ITEM_CLASS} onSelect={() => void openFolderUpload()}>
            <FolderUp aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
            Upload folder
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <FolderUploadDialog
        open={folderUploadOpen}
        onClose={() => setFolderUploadOpen(false)}
      />
    </>
  );
}
