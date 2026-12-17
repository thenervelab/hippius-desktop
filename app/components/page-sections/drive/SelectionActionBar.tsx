import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useAtomValue, useSetAtom } from "jotai";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { FolderInput, Link2, Trash2, X } from "lucide-react";
import { menuGroups, type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import PointerMenu from "@/components/ui/context-menu/PointerMenu";
import { rowLabels, useStars } from "@/app/lib/starred/useStars";
import { canStar } from "@/app/lib/starred/starState";
import { starMenuLabel, StarMenuIcon } from "@/app/lib/starred/starMenu";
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
  deleteTone,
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

export interface MenuPoint {
  x: number;
  y: number;
}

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
  /** A right-click on a picked row: the same actions as a menu, there. */
  menuAt?: MenuPoint | null;
  onMenuClose?: () => void;
}

/**
 * What can be done with everything that is picked, on the files toolbar's line
 * and in the right-click menu of a picked row. An action that does not apply
 * to all of it is left out.
 */
const SelectionActionBar: React.FC<SelectionActionBarProps> = ({
  onDelete,
  isDeleting = false,
  basePath,
  menuAt,
  onMenuClose,
}) => {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const { selectedFiles, clearSelection, trashNowRef, askDeleteRef } = useFileSelection();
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
  // Share via link, under the row menu's own gates. A link is for one file or
  // folder, so it is not offered for several.
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
  const memberFolderShares = useAtomValue(memberFolderSharesEnabledAtom);
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const offersShare =
    shareEnabled &&
    selectedFiles.length === 1 &&
    selectedFiles.every(
      (f) =>
        (f.isFolder || f.syncStatus === "synced") &&
        offersShareAction(f, memberDriveLabels, { memberFolderShares, writableMemberDriveLabels }),
    );
  const shareRefusal =
    offersShare && selectedFiles[0].isFolder && !canShareFolder(selectedFiles[0], folderSharesEnabled)
      ? FOLDER_SHARE_DISABLED_TOOLTIP
      : undefined;
  const shareSelection = () => {
    if (shareRefusal) return;
    setShareModalFile(shareTargetFor(selectedFiles[0], basePath));
  };
  const toolbar = useDockSelection(selectedFiles.length > 0);

  // Close dialog when selection is cleared (after successful deletion)
  useEffect(() => {
    if (selectedFiles.length === 0 && showDeleteDialog) {
      setShowDeleteDialog(false);
    }
  }, [selectedFiles.length, showDeleteDialog]);

  // A row's menu picks that row and asks here, in the same dialog.
  useEffect(() => {
    const ask = (forever: boolean) => {
      if (isDeleting) return;
      setDialogForever(forever);
      setShowDeleteDialog(true);
    };
    askDeleteRef.current = ask;
    return () => {
      if (askDeleteRef.current === ask) askDeleteRef.current = null;
    };
  }, [askDeleteRef, isDeleting]);

  const openForever = () => {
    if (selectedFiles.length === 0 || isDeleting) return;
    setDialogForever(true);
    setShowDeleteDialog(true);
  };

  const moveSelectionToTrash = () => {
    if (selectedFiles.length === 0) return;
    const files = [...selectedFiles];
    // A move of its own, so it need not wait for one still running.
    if (trashNowRef.current) {
      clearSelection();
      trashNowRef.current(...files);
      return;
    }
    if (isDeleting) return;
    clearSelection();
    onDelete(files, undefined, "trash");
  };

  useTrashShortcuts({
    enabled: trashEnabled && offersDelete && selectedFiles.length > 0 && !showDeleteDialog,
    onTrash: () => (scope.skipsTrash && scope.canDeleteForever ? openForever() : moveSelectionToTrash()),
    onForever: () => (scope.canDeleteForever ? openForever() : toast.error(NOT_YOURS_TO_DELETE)),
  });

  if (selectedFiles.length === 0) {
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

  const share: ActionItem[] = offersShare
    ? [
        {
          itemTitle: "Share via link",
          icon: <Link2 className="size-4" />,
          onItemClick: shareSelection,
          disabled: isDeleting || Boolean(shareRefusal),
          tooltip: shareRefusal,
        },
      ]
    : [];
  const star: ActionItem[] =
    starrable.length > 0
      ? [
          {
            itemTitle: starMenuLabel(selectionStarred),
            icon: <StarMenuIcon starred={selectionStarred} />,
            onItemClick: () => void stars.toggleRows(starrable, basePath),
            disabled: isDeleting,
          },
        ]
      : [];
  const move: ActionItem[] = offersMove
    ? [
        {
          itemTitle: "Move to\u2026",
          icon: <FolderInput className="size-4" />,
          onItemClick: () => driveMove?.openMoveDialog(selectedFiles),
          disabled: !canMove || isDeleting,
          tooltip: canMove ? undefined : MOVE_DISABLED_TOOLTIP,
        },
      ]
    : [];
  const remove: ActionItem[] = offersDelete
    ? [
        {
          itemTitle: deleteText,
          icon: <Trash2 className="size-4" />,
          onItemClick: handleDeleteClick,
          disabled: isDeleting,
          tooltip: deleteTitle,
          // Neutral while it moves to Trash (Undo brings it back); red only
          // where it deletes for good, Option held included.
          variant: deleteTone(mode),
        },
      ]
    : [];

  return (
    <>
      {toolbar?.host &&
        createPortal(
          <SelectionToolbar files={selectedFiles}>
            <SelectionToolbarButton
              icon={<X className="size-4" />}
              label="Clear selection"
              onClick={clearSelection}
              disabled={isDeleting}
            />
            {[...share, ...star, ...move, ...remove].map((action) => (
              <SelectionToolbarButton
                key={String(action.itemTitle)}
                icon={action.icon}
                label={String(action.itemTitle)}
                onClick={() => action.onItemClick?.()}
                disabled={action.disabled}
                title={action.tooltip}
                destructive={action.variant === "destructive"}
              />
            ))}
          </SelectionToolbar>,
          toolbar.host,
        )}
      {menuAt && (
        <PointerMenu
          x={menuAt.x}
          y={menuAt.y}
          label={`Actions for ${selectedFiles.length} selected items`}
          items={menuGroups([...share, ...star, ...move], remove)}
          onClose={() => onMenuClose?.()}
        />
      )}
      {dialog}
    </>
  );
};

export default SelectionActionBar;
