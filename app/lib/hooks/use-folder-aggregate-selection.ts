import { useCallback } from "react";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { folderContains } from "@/app/contexts/fileSelectionLogic";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/**
 * Visual selection helpers layered on top of the flat
 * `selectedFiles` array in `FileSelectionContext`. The flat array is
 * the source of truth; cascade/aggregate semantics derive from it
 * without forcing the context to track explicit parent/child pointers.
 */
export interface FolderAggregateSelection {
    isVisuallySelected: (
        file: FormattedUserFile,
        ancestorChain: FormattedUserFile[],
    ) => boolean;
    classifyVisualSelection: (
        file: FormattedUserFile,
        ancestorChain: FormattedUserFile[],
    ) => "direct" | "cascade" | "none";
    clearAggregateSelection: (folder: FormattedUserFile) => void;
}

export function useFolderAggregateSelection(): FolderAggregateSelection {
    const { isFileSelected, removeDescendantsOf } = useFileSelection();

    const classifyVisualSelection = useCallback(
        (file: FormattedUserFile, ancestorChain: FormattedUserFile[]) => {
            if (isFileSelected(file)) return "direct" as const;
            for (const ancestor of ancestorChain) {
                if (isFileSelected(ancestor) && folderContains(ancestor, file)) {
                    return "cascade" as const;
                }
            }
            return "none" as const;
        },
        [isFileSelected],
    );

    const isVisuallySelected = useCallback(
        (file: FormattedUserFile, ancestorChain: FormattedUserFile[]) =>
            classifyVisualSelection(file, ancestorChain) !== "none",
        [classifyVisualSelection],
    );

    /**
     * Drop every individually-selected descendant of `folder` from the
     * selection set. The folder itself is left untouched — callers
     * combine this with their own folder add/remove as needed.
     */
    const clearAggregateSelection = useCallback(
        (folder: FormattedUserFile) => {
            removeDescendantsOf(folder);
        },
        [removeDescendantsOf],
    );

    return {
        isVisuallySelected,
        classifyVisualSelection,
        clearAggregateSelection,
    };
}
