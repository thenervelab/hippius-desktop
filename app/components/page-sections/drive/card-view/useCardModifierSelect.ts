import { useCallback, useRef } from "react";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { selectionKey } from "@/app/contexts/fileSelectionLogic";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";

/**
 * Cmd/Ctrl-click and Shift-click on cards, as on rows in the list view:
 * they select without Select mode, and the selection bar follows. Shift
 * extends from the last Cmd/Ctrl-clicked card over the cards in the order
 * shown (`cards`). A plain click drops such a selection.
 *
 * `onCardClick` answers whether it handled the click; a click it did not
 * handle opens the card as before.
 */
export function useCardModifierSelect(cards: FormattedUserFile[]): {
  onCardClick: (file: FormattedUserFile, e: Pick<MouseEvent, "metaKey" | "ctrlKey" | "shiftKey">) => boolean;
} {
  const {
    isSelectionMode,
    selectedFiles,
    toggleFileSelection,
    toggleFolderSelection,
    selectAllFiles,
    unselectAllFiles,
  } = useFileSelection();
  const anchorRef = useRef<string | null>(null);
  const onCardClick = useCallback(
    (file: FormattedUserFile, e: Pick<MouseEvent, "metaKey" | "ctrlKey" | "shiftKey">) => {
      // In Select mode a click already toggles the card (`FileCard`).
      if (isSelectionMode) return false;
      if (e.metaKey || e.ctrlKey || e.shiftKey) {
        if (!isSelectableRow(file)) return true;
        const key = selectionKey(file);
        if (e.shiftKey) {
          selectAllFiles(rangeBetween(cards, selectionKey, anchorRef.current, key));
          return true;
        }
        anchorRef.current = key;
        if (file.isFolder) toggleFolderSelection(file);
        else toggleFileSelection(file);
        return true;
      }
      anchorRef.current = null;
      if (selectedFiles.length > 0) unselectAllFiles();
      return false;
    },
    [cards, isSelectionMode, selectedFiles.length, selectAllFiles, toggleFileSelection, toggleFolderSelection, unselectAllFiles],
  );
  return { onCardClick };
}
