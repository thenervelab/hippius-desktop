import { useCallback, useMemo } from "react";
import type { Row } from "@tanstack/react-table";

import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { coveringFolder, selectionWithoutRow } from "@/app/contexts/fileSelectionLogic";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useFolderAggregateSelection } from "@/app/lib/hooks/use-folder-aggregate-selection";

const NO_FOLDERS: FormattedUserFile[] = [];

/** Which of the table's own rows are picked, and taking one in or out. */
export function useTopLevelSelection({
  normalizedSubfolderPath,
  visibleRows,
}: {
  normalizedSubfolderPath: string;
  visibleRows: Row<FormattedUserFile>[];
}) {
  const {
    selectedFiles,
    toggleFileSelection,
    toggleFolderSelection,
    removeFileFromSelection,
    addFilesToSelection,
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

  return {
    isVisuallySelected,
    cascadeAncestorChain,
    handleToggleTopLevelRow,
  };
}
