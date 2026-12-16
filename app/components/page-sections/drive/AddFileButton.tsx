"use client";

import { forwardRef, useImperativeHandle, useRef } from "react";

import { Button } from "@/components/ui";
import { ArrowUpToLine } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

import UploadFileHost, { type UploadFileHostRef } from "./UploadFileHost";
import {
  TOOLBAR_BUTTON_GAP,
  UPLOAD_FILE_BUTTON_LABEL,
  UPLOAD_FILE_LABEL,
} from "./uploadActions";

type AddButtonProps = {
  className?: string;
  /**
   * Icon size, so the glyph can be scaled with the row the button sits
   * in. The default matches this button's own 14px label; the drive
   * page's folder-list toolbar is a compact 12px row and passes a
   * smaller one. Left to the caller because the icon has to match its
   * NEIGHBOURS, which this component cannot see — a fixed `size-4` beside
   * a 12px sibling is what made the arrow look oversized.
   */
  iconClassName?: string;
  /** Uploads will be refused: the button is disabled, with no dialog. */
  storageBlocked?: boolean;
  defaultFolderLabel?: string | null;
};

/** "File" in a toolbar: the upload dialog (`UploadFileHost`) with its button. */
const AddButton = forwardRef<UploadFileHostRef, AddButtonProps>(
  ({ className, iconClassName = "size-4", storageBlocked = false, defaultFolderLabel }, ref) => {
    const host = useRef<UploadFileHostRef>(null);
    useImperativeHandle(
      ref,
      () => ({
        open: async () => host.current?.open(),
        openWithFiles: async (files) => host.current?.openWithFiles(files),
        openWithPaths: async (paths) => host.current?.openWithPaths(paths),
        isDialogOpen: () => host.current?.isDialogOpen() ?? false,
      }),
      [],
    );

    return (
      <>
        <Button
          variant="primary"
          size="auto"
          className={cn(
            "h-[30px] px-3 py-[10px] rounded-[6px]",
            TOOLBAR_BUTTON_GAP,
            "font-geist text-[14px] tracking-[-0.28px] leading-[1.109]",
            className,
          )}
          onClick={() => void host.current?.open()}
          disabled={storageBlocked}
          title={
            storageBlocked
              ? "Storage full. Upgrade or subscribe to upload."
              : UPLOAD_FILE_LABEL
          }
        >
          <ArrowUpToLine className={cn("shrink-0", iconClassName)} />
          {UPLOAD_FILE_BUTTON_LABEL}
        </Button>

        <UploadFileHost
          ref={host}
          storageBlocked={storageBlocked}
          defaultFolderLabel={defaultFolderLabel}
        />
      </>
    );
  },
);

AddButton.displayName = "AddButton";

export default AddButton;
