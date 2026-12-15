import { useCallback, useMemo, useRef } from "react";
import type { Row } from "@tanstack/react-table";

import { selectionKey, useFileSelection } from "@/app/contexts/FileSelectionContext";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useFolderAggregateSelection } from "@/app/lib/hooks/use-folder-aggregate-selection";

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

  /**
   * Cascade ancestor (singular) — the top-level folder row that is
   * currently selected and contains every visible row at this level.
   * The console supports an arbitrary-depth chain; on desktop the
   * top-level table only ever renders one level (drilling deeper
   * happens inside `ExpandedFolderRows`), so a single optional
   * ancestor is enough here. Deeper chains are propagated into the
   * expanded rows separately.
   */
  const cascadeAncestor = useMemo<FormattedUserFile | null>(() => {
    for (const sel of selectedFiles) {
      if (!sel.isFolder) continue;
      if ((sel.parentRelativePath ?? "") === normalizedSubfolderPath) {
        // A folder rendered at this level is selected — every row
        // below it that's a strict descendant should cascade-render.
        return sel;
      }
    }
    return null;
  }, [selectedFiles, normalizedSubfolderPath]);

  const cascadeAncestorChain = useMemo<FormattedUserFile[]>(
    () => (cascadeAncestor ? [cascadeAncestor] : []),
    [cascadeAncestor],
  );

  /**
   * Cascade-aware toggle for top-level rows. Branches by why the row
   * currently renders checked:
   *   - "direct": row itself is in selectedFiles → just remove it (and
   *     wipe any straggling individual descendant selections if it's
   *     a folder, so the visual is fully clean).
   *   - "cascade": an ancestor folder is selected and this row is
   *     visually checked through that → split the ancestor out into
   *     its visible siblings minus the clicked path.
   *   - "none": fresh selection. Folders use `toggleFolderSelection`
   *     (subsumes existing descendants); files use
   *     `toggleFileSelection`.
   */
  const handleToggleTopLevelRow = useCallback(
    (file: FormattedUserFile) => {
      // Always annotate with the parent path of the row so the
      // selection identity is unambiguous downstream.
      const annotated: FormattedUserFile = {
        ...file,
        parentRelativePath: file.isFolder
          ? normalizedSubfolderPath
          : file.parentRelativePath,
      };
      const kind = classifyVisualSelection(annotated, cascadeAncestorChain);

      if (kind === "cascade" && cascadeAncestor) {
        // Replace the ancestor folder selection with the visible
        // siblings (other than the clicked row). Past this level we
        // can't enumerate descendants the user hasn't expanded, so
        // those branches stay collapsed under the ancestor's
        // disappearance — same trade-off as the console.
        const visibleAtThisLevel = visibleRows
          .map((row) => row.original)
          .filter((other) => {
            const sameLabel =
              (other.label ?? "") === (cascadeAncestor.label ?? "");
            return sameLabel;
          });
        removeFileFromSelection(cascadeAncestor);
        const siblings = visibleAtThisLevel
          .filter((other) => {
            if (other === file) return false;
            if (other.isFolder && file.isFolder) {
              return (
                (other.actualFileName ?? other.name) !==
                (file.actualFileName ?? file.name)
              );
            }
            return (
              (other.actualFileName ?? other.name) !==
              (file.actualFileName ?? file.name)
            );
          })
          .map((other) => ({
            ...other,
            parentRelativePath: other.isFolder
              ? normalizedSubfolderPath
              : other.parentRelativePath,
          }));
        addFilesToSelection(siblings);
        return;
      }

      if (kind === "direct") {
        removeFileFromSelection(annotated);
        if (annotated.isFolder) {
          clearAggregateSelection(annotated);
        }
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
      classifyVisualSelection,
      cascadeAncestor,
      cascadeAncestorChain,
      normalizedSubfolderPath,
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
  const annotateTopLevel = (file: FormattedUserFile): FormattedUserFile => ({
    ...file,
    parentRelativePath: file.isFolder ? normalizedSubfolderPath : file.parentRelativePath,
  });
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
