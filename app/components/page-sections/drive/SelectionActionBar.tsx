import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useAtomValue, useSetAtom } from "jotai";
import { Button } from "@/components/ui/button/NewButton";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { FolderSymlink, Link2, MoreHorizontal, Trash2, X } from "lucide-react";
import TableActionMenu from "@/components/ui/alt-table/TableActionMenu";
import { rowLabels, useStars } from "@/app/lib/starred/useStars";
import { canStar } from "@/app/lib/starred/starState";
import { starMenuItem, starMenuLabel, StarMenuIcon } from "@/app/lib/starred/starMenu";
import { useDriveMove } from "./move/DriveMoveProvider";
import { MOVE_DISABLED_TOOLTIP } from "@/app/lib/utils/renameGating";
import DeleteConfirmationDialog from "./DeleteConfirmationDialog";
import SelectionToolbar, { SelectionToolbarButton } from "./SelectionToolbar";
import { useDockSelection } from "./SelectionToolbarSlot";
import {
  driveTrashEnabledAtom,
  folderShareFeatureEnabledAtom,
  memberFolderSharesEnabledAtom,
  shareFeatureEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import {
  deleteLabel,
  deleteScope,
  offersDeleteOnRow,
  resolveDeleteMode,
  rowDriveLabel,
  useDeleteRules,
  useOptionKeyHeld,
  type DeleteMode,
} from "@/app/lib/trash/deleteMode";
import { toast } from "sonner";
import { useMemberDriveLabels, useWritableMemberDriveLabels } from "@/app/lib/hooks/useSharedDriveRoles";
import {
  canShareFolder,
  FOLDER_SHARE_DISABLED_TOOLTIP,
  offersShareAction,
  offersWriteAction,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";
import { trashShortcutHint, useTrashShortcuts } from "@/app/lib/hooks/useTrashShortcuts";

/** Rust's sentence for the same refusal (`trash::NOT_YOURS_TO_DELETE`). */
const NOT_YOURS_TO_DELETE = "Only the drive's owner or a manager can delete items forever.";
/** A link is made for one file or folder at a time. */
const SHARE_ONE_AT_A_TIME = "Share one item at a time";

interface SelectionActionBarProps {
  /**
   * `turnOffLinks[i]`: the links to turn off once `files[i]` is deleted.
   * `mode` is `trash` for Move to Trash; anything else deletes for good.
   */
  onDelete: (files: FormattedUserFile[], turnOffLinks?: string[][], mode?: DeleteMode) => void;
  isDeleting?: boolean;
  /**
   * The folder the view shows, for a selected folder that carries only its
   * own name (Star resolves its path against it).
   */
  basePath?: string | null;
}

const SelectionActionBar: React.FC<SelectionActionBarProps> = ({
  onDelete,
  isDeleting = false,
  basePath,
}) => {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const { isSelectionMode, selectedFiles, clearSelection } = useFileSelection();
  // The overflow's Star: "Unstar" once every starrable item in the
  // selection is starred, one request batch and one toast either way.
  const stars = useStars(rowLabels(selectedFiles));
  const starrable = selectedFiles.filter((f) => canStar(f, basePath));
  const selectionStarred = stars.allStarred(starrable, basePath);
  // With Trash on, the button moves to Trash (no confirm, Undo); Option, or
  // the "Skip Trash" setting, makes it Delete forever, which asks first, but
  // only in drives this account owns or manages (Rust's rules). With Trash
  // off it is today's Delete, word for word.
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  const { rules } = useDeleteRules();
  const optionHeld = useOptionKeyHeld();
  const scope = deleteScope(rules?.drives, selectedFiles.map(rowDriveLabel));
  // With Trash on, the bar deletes only what each row's own menu would: a
  // row browsed from the server in a drive this account can only view has
  // no Delete, so a selection holding one offers none either. With Trash off
  // the button is today's, untouched.
  const memberDriveLabels = useMemberDriveLabels();
  const writableMemberDriveLabels = useWritableMemberDriveLabels();
  const offersDelete =
    !trashEnabled ||
    selectedFiles.every((f) =>
      offersDeleteOnRow(f, trashEnabled, offersWriteAction(f, memberDriveLabels, writableMemberDriveLabels)),
    );
  const mode = resolveDeleteMode(trashEnabled, scope.skipsTrash, optionHeld, scope.canDeleteForever);
  // Which confirmation is open: frozen when it opens, so releasing Option
  // while it is up does not change what it asks.
  const [dialogForever, setDialogForever] = useState(false);
  // Move sits beside Delete inside a drive folder, under the Rename gates:
  // offered when every item may be written, enabled when every one is
  // settled.
  const driveMove = useDriveMove();
  const offersMove = Boolean(driveMove) && selectedFiles.length > 0 && selectedFiles.every((f) => driveMove?.offersMove(f));
  const canMove = offersMove && selectedFiles.every((f) => driveMove?.canMove(f));
  // Share via link, under each row menu's own gates: offered when every item
  // could be shared, enabled for one.
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
  const memberFolderShares = useAtomValue(memberFolderSharesEnabledAtom);
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const offersShare =
    shareEnabled &&
    selectedFiles.length > 0 &&
    selectedFiles.every(
      (f) =>
        (f.isFolder || f.syncStatus === "synced") &&
        offersShareAction(f, memberDriveLabels, { memberFolderShares, writableMemberDriveLabels }),
    );
  const shareRefusal =
    selectedFiles.length !== 1
      ? SHARE_ONE_AT_A_TIME
      : selectedFiles[0].isFolder && !canShareFolder(selectedFiles[0], folderSharesEnabled)
        ? FOLDER_SHARE_DISABLED_TOOLTIP
        : undefined;
  const shareSelection = () => {
    if (shareRefusal) return;
    setShareModalFile(shareTargetFor(selectedFiles[0], basePath));
  };
  const toolbar = useDockSelection(isSelectionMode || selectedFiles.length > 0);

  // Close dialog when selection is cleared (after successful deletion)
  useEffect(() => {
    if (selectedFiles.length === 0 && showDeleteDialog) {
      setShowDeleteDialog(false);
    }
  }, [selectedFiles.length, showDeleteDialog]);

  const openForever = () => {
    if (selectedFiles.length === 0 || isDeleting) return;
    setDialogForever(true);
    setShowDeleteDialog(true);
  };

  const moveSelectionToTrash = () => {
    if (selectedFiles.length === 0 || isDeleting) return;
    const files = [...selectedFiles];
    clearSelection();
    onDelete(files, undefined, "trash");
  };

  useTrashShortcuts({
    enabled: trashEnabled && offersDelete && selectedFiles.length > 0 && !showDeleteDialog,
    onTrash: () => (scope.skipsTrash && scope.canDeleteForever ? openForever() : moveSelectionToTrash()),
    onForever: () => (scope.canDeleteForever ? openForever() : toast.error(NOT_YOURS_TO_DELETE)),
  });

  // Cmd/Shift-click selects without the mode, and gets the bar too.
  if (!isSelectionMode && selectedFiles.length === 0) {
    return null;
  }

  const handleDeleteClick = () => {
    if (selectedFiles.length === 0) return;
    if (mode === "trash") {
      moveSelectionToTrash();
      return;
    }
    setDialogForever(mode === "forever");
    setShowDeleteDialog(true);
  };

  const handleConfirmDelete = (filesToDelete: FormattedUserFile[], turnOffLinks?: string[][]) => {
    onDelete(filesToDelete, turnOffLinks, dialogForever ? "forever" : "legacy");
    // Don't close dialog here - it will close automatically when selection is cleared after successful deletion
  };

  const handleDialogCancel = (open: boolean) => {
    setShowDeleteDialog(open);
    // Don't clear selection when user cancels dialog
  };

  const deleteTitle = mode === "legacy" ? undefined : `${deleteLabel(mode)} (${trashShortcutHint(mode)})`;
  const deleteText = isDeleting ? (mode === "trash" ? "Moving..." : "Deleting...") : deleteLabel(mode);

  const dialog = (
    <DeleteConfirmationDialog
      open={showDeleteDialog}
      onOpenChange={handleDialogCancel}
      onConfirm={handleConfirmDelete}
      isLoading={isDeleting}
      forever={dialogForever}
    />
  );

  if (toolbar) {
    return (
      <>
        {toolbar.host &&
          createPortal(
            <SelectionToolbar files={selectedFiles}>
              <SelectionToolbarButton
                icon={<X className="size-4" />}
                label="Clear selection"
                onClick={clearSelection}
                disabled={isDeleting}
              />
              {offersShare && (
                <SelectionToolbarButton
                  icon={<Link2 className="size-4" />}
                  label="Share via link"
                  onClick={shareSelection}
                  disabled={isDeleting || Boolean(shareRefusal)}
                  title={shareRefusal}
                />
              )}
              {starrable.length > 0 && (
                <SelectionToolbarButton
                  icon={<StarMenuIcon starred={selectionStarred} />}
                  label={starMenuLabel(selectionStarred)}
                  onClick={() => void stars.toggleRows(starrable, basePath)}
                  disabled={isDeleting}
                />
              )}
              {offersMove && (
                <SelectionToolbarButton
                  icon={<FolderSymlink className="size-4" />}
                  label="Move"
                  onClick={() => driveMove?.openMoveDialog(selectedFiles)}
                  disabled={!canMove || isDeleting}
                  title={!canMove ? MOVE_DISABLED_TOOLTIP : undefined}
                />
              )}
              {offersDelete && (
                <SelectionToolbarButton
                  icon={<Trash2 className="size-4" />}
                  label={deleteText}
                  onClick={handleDeleteClick}
                  disabled={selectedFiles.length === 0 || isDeleting}
                  title={deleteTitle}
                />
              )}
            </SelectionToolbar>,
            toolbar.host,
          )}
        {dialog}
      </>
    );
  }

  // A page whose toolbar gives the selection no line (Starred).
  return (
    <>
      <div className="fixed bottom-8 left-1/2 transform -translate-x-1/2 z-50 w-full max-w-lg">
        <div className="bg-primary-50 text-grey-100 rounded-full shadow-lg px-4 py-2 flex items-center justify-between">
          <div className="font-medium text-sm">
            {selectedFiles.length}{" "}
            {selectedFiles.length === 1 ? "file" : "files"} selected
          </div>
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={clearSelection}
              className="hover:!text-grey-90 !text-grey-100"
              disabled={isDeleting}
            >
              Cancel
            </Button>
            {offersMove && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => driveMove?.openMoveDialog(selectedFiles)}
                disabled={!canMove || isDeleting}
                title={!canMove ? MOVE_DISABLED_TOOLTIP : undefined}
                className="flex items-center gap-1 hover:!text-grey-90 !text-grey-100"
              >
                <FolderSymlink className="w-4 h-4" />
                <span>Move</span>
              </Button>
            )}
            {starrable.length > 0 && (
              <TableActionMenu
                dropdownTitle=""
                items={[
                  starMenuItem(
                    selectionStarred,
                    () => void stars.toggleRows(starrable, basePath),
                    isDeleting,
                  ),
                ]}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="More actions"
                  title="More actions"
                  disabled={isDeleting}
                  className="flex items-center hover:!text-grey-90 !text-grey-100"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </Button>
              </TableActionMenu>
            )}
            {offersDelete && (
            <Button
              variant="destructive"
              size="sm"
              onClick={handleDeleteClick}
              disabled={selectedFiles.length === 0 || isDeleting}
              className="flex items-center gap-1 whitespace-nowrap hover:!text-error-70 !text-grey-100"
              aria-label={mode === "legacy" ? undefined : deleteLabel(mode)}
              title={deleteTitle}
            >
              <Trash2 className="w-4 h-4" />
              {/* "Move to Trash" and "Delete forever" are longer than the
                  narrowest window has room for beside Cancel and Move: there
                  the button is its icon, named by its label and tooltip. */}
              <span className={mode === "legacy" ? undefined : "max-sm:hidden"}>
                {deleteText}
              </span>
            </Button>
            )}
          </div>
        </div>
      </div>

      {dialog}
    </>
  );
};

export default SelectionActionBar;

/**
 * Room at the foot of a page whose selection bar floats over it, so
 * the last row can scroll clear of the bar. It goes AFTER the file box,
 * never inside it: room inside drew an empty band under the last row, which
 * read as the box running on past the files.
 */
export function SelectionBarRoom() {
  const { isSelectionMode, selectedFiles } = useFileSelection();
  if (!isSelectionMode && selectedFiles.length === 0) return null;
  return <div aria-hidden="true" data-selection-bar-room className="h-20" />;
}
