import React, { useEffect, useMemo, useState } from "react";

import ConfirmationDialog from "@/app/components/ConfirmationDialog";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { deleteShareLinksNote } from "./deleteShareLinksNote";
import TurnOffLinksOption from "./TurnOffLinksOption";
import { useCaptureLinkTokens } from "./useCaptureInsightsItem";
import {
  DELETE_FOREVER_BUTTON,
  DELETE_FOREVER_TITLE,
  deleteForeverText,
} from "@/app/lib/trash/copy";

interface DeleteConfirmationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * `turnOffLinks[i]` are the links to turn off once `filesToDelete[i]` is
   * deleted ("Also turn off its links"); `undefined` when there are none
   * or the box was unticked.
   */
  onConfirm: (filesToDelete: FormattedUserFile[], turnOffLinks?: string[][]) => void;
  isLoading?: boolean;
  /**
   * `forever`: the server keeps a Trash, so this is the delete that skips
   * it, and says so. Absent: today's words, unchanged.
   */
  forever?: boolean;
}

/**
 * Drive-specific delete confirm.
 *
 * Owns the FileSelection -> filesToDelete mapping and the multi-file
 * list of names; the card and its buttons are `ConfirmationDialog`'s.
 */
const DeleteConfirmationDialog: React.FC<DeleteConfirmationDialogProps> = ({
  open,
  onOpenChange,
  onConfirm,
  isLoading = false,
  forever = false,
}) => {
  const { selectedFiles, clearSelection } = useFileSelection();
  // A capture's links, found the way its Insights find them.
  const linkTokens = useCaptureLinkTokens();
  const links = useMemo(() => selectedFiles.map(linkTokens), [selectedFiles, linkTokens]);
  const linkCount = useMemo(() => new Set(links.flat()).size, [links]);
  // Ticked by default each time the dialog opens.
  const [turnOff, setTurnOff] = useState(true);
  useEffect(() => {
    if (open) setTurnOff(true);
  }, [open]);

  const handleCancel = () => {
    if (isLoading) return;
    onOpenChange(false);
    clearSelection();
  };

  const handleConfirm = () => {
    const filesToDelete = [...selectedFiles];
    const turnOffLinks = turnOff && linkCount > 0 ? links : undefined;
    clearSelection();
    onOpenChange(false);
    onConfirm(filesToDelete, turnOffLinks);
  };

  const fileCount = selectedFiles.length;
  const isMultiple = fileCount > 1;
  const heading = forever ? DELETE_FOREVER_TITLE : isMultiple ? "Delete Files" : "Delete File";
  const confirmLabel = isLoading
    ? "Deleting..."
    : forever
      ? DELETE_FOREVER_BUTTON
      : `Delete ${isMultiple ? "Files" : "File"}`;
  const names = selectedFiles.map((f) => (f.actualFileName || f.name).split("/").pop() || f.name);

  return (
    <ConfirmationDialog
      open={open}
      onClose={handleCancel}
      onBack={handleCancel}
      onConfirm={handleConfirm}
      heading={heading}
      text={
        forever ? (
          deleteForeverText(names)
        ) : (
          <>
            Are you sure you want to delete{" "}
            {isMultiple ? `these ${fileCount} files` : "this file"}? This action
            cannot be undone.
          </>
        )
      }
      // The box says what happens to the links when there are any to find.
      helperText={linkCount > 0 ? undefined : deleteShareLinksNote(selectedFiles)}
      button={confirmLabel}
      confirmVariant="destructive"
      disableButton={isLoading || fileCount === 0}
      disableBackButton={isLoading}
    >
      {selectedFiles.length > 0 && (
        <ul
            aria-label="Files to delete"
            className="max-h-40 divide-y divide-drive-border overflow-y-auto rounded-lg border border-drive-border bg-drive-surface"
          >
            {selectedFiles.slice(0, 5).map((file, index) => (
              <li
                key={
                  file.arionHash ||
                  `${file.actualFileName || file.name}-${index}`
                }
                className="truncate px-3 py-2 text-body-03 text-drive-text"
                title={names[index]}
              >
                {names[index]}
              </li>
            ))}
            {selectedFiles.length > 5 && (
              <li className="px-3 py-2 text-body-04 text-drive-text-muted">
                and {selectedFiles.length - 5} more
              </li>
            )}
          </ul>
      )}
      <TurnOffLinksOption
        checked={turnOff}
        onChange={setTurnOff}
        linkCount={linkCount}
        multiple={isMultiple}
        disabled={isLoading}
      />
    </ConfirmationDialog>
  );
};

export default DeleteConfirmationDialog;
