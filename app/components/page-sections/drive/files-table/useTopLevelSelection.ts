import { useCallback, useMemo, useRef } from "react";
import type { Row } from "@tanstack/react-table";

import { selectionKey, useFileSelection } from "@/app/contexts/FileSelectionContext";
import { coveringFolder, selectionWithoutRow } from "@/app/contexts/fileSelectionLogic";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useFolderAggregateSelection } from "@/app/lib/hooks/use-folder-aggregate-selection";

const NO_FOLDERS: FormattedUserFile[] = [];

/** Selecting the table's own rows: the checkbox, and Cmd or Shift clicks. */
export function useTopLevelSelection({
  normalizedSubfolderPath,
  visibleRows,
}: {
  normalizedSubfolderPath: string;
  visibleRows: Row<FormattedUserFile>[];
}) {
  const {
    isSelectionMode,
    selectedFiles,
    toggleFileSelection,
    toggleFolderSelection,
    removeFileFromSelection,
    addFilesToSelection,
    selectAllFiles,
    unselectAllFiles,
  } = useFileSelection();
  const {
    isVisuallySelected,
    classifyVisualSelection,
    clearAggregateSelection,
  } = useFolderAggregateSelection();

  // The selected folders: a row inside one of them shows as ticked. Usually a
  // row in an expanded folder, but a flat list (Starred, Recent) can also hold
  // a folder and something inside it.
  const cascadeAncestorChain = useMemo(() => {
    const folders = selectedFiles.filter((file) => file.isFolder);
    return folders.length > 0 ? folders : NO_FOLDERS;
  }, [selectedFiles]);

  // Every row carries its parent folder, so two folders of one name differ.
  const annotateTopLevel = useCallback(
    (file: FormattedUserFile): FormattedUserFile => ({
      ...file,
      parentRelativePath: file.isFolder ? normalizedSubfolderPath : file.parentRelativePath,
    }),
    [normalizedSubfolderPath],
  );

  /** Ticks or unticks a row, by why it shows as it does. */
  const handleToggleTopLevelRow = useCallback(
    (file: FormattedUserFile) => {
      const annotated = annotateTopLevel(file);
      const kind = classifyVisualSelection(annotated, cascadeAncestorChain);

      if (kind === "cascade") {
        const folder = coveringFolder(annotated, cascadeAncestorChain);
        if (!folder) return;
        removeFileFromSelection(folder);
        addFilesToSelection(
          selectionWithoutRow(annotated, folder, visibleRows.map((row) => annotateTopLevel(row.original))),
        );
        return;
      }

      if (kind === "direct") {
        removeFileFromSelection(annotated);
        if (annotated.isFolder) clearAggregateSelection(annotated);
        return;
      }

      if (annotated.isFolder) {
        clearAggregateSelection(annotated);
        toggleFolderSelection(annotated);
      } else {
        toggleFileSelection(annotated);
      }
    },
    [
      annotateTopLevel,
      classifyVisualSelection,
      cascadeAncestorChain,
      visibleRows,
      addFilesToSelection,
      removeFileFromSelection,
      clearAggregateSelection,
      toggleFolderSelection,
      toggleFileSelection,
    ],
  );

  // Shift-click extends from the last Cmd/Ctrl-clicked row, over the
  // rows in the order they are shown.
  const selectionAnchorRef = useRef<string | null>(null);
  const modifierSelect = (file: FormattedUserFile, range: boolean) => {
    const annotated = annotateTopLevel(file);
    const key = selectionKey(annotated);
    if (range) {
      const rows = (visibleRows ?? []).map((row) => annotateTopLevel(row.original));
      selectAllFiles(rangeBetween(rows, selectionKey, selectionAnchorRef.current, key));
      return;
    }
    selectionAnchorRef.current = key;
    if (annotated.isFolder) toggleFolderSelection(annotated);
    else toggleFileSelection(annotated);
  };
  const clearModifierSelection = () => {
    selectionAnchorRef.current = null;
    if (!isSelectionMode && selectedFiles.length > 0) unselectAllFiles();
  };

  return {
    isVisuallySelected,
    cascadeAncestorChain,
    handleToggleTopLevelRow,
    modifierSelect,
    clearModifierSelection,
  };
}
