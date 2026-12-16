import { useCallback, useRef, useState } from "react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import useDeleteFile from "@/app/lib/hooks/use-delete-file";
import { useDeleteMenuAction, type DeleteMode } from "@/app/lib/trash/deleteMode";

/**
 * Identity key for an item currently mid-deletion. Files carry their
 * full sync-root-relative path in `actualFileName`, but folder rows only
 * carry the basename, so the `parentPath` context must be supplied by
 * the caller (e.g. `normalizedSubfolderPath` for top-level rows,
 * `folderRelativePath` for nested rows).
 */
const getDeletionItemKey = (
  file: FormattedUserFile,
  parentPath: string,
): string => {
  const name = file.actualFileName ?? file.name;
  if (file.isFolder) {
    const fullPath = parentPath ? `${parentPath}/${name}` : name;
    return `folder:${file.label ?? ""}::${fullPath}`;
  }
  return `file:${file.label ?? ""}::${name}`;
};

/** Deleting rows, and which of them are still being deleted. */
export function useRowDeletion(normalizedSubfolderPath: string) {
  // State for captured files to delete (to handle timing issue with clearSelection)
  const [filesToDelete, setFilesToDelete] = useState<FormattedUserFile[]>([]);

  // ── Mid-deletion tracking ───────────────────────────────────────
  // Keys in this Set are items whose delete IPC is still in flight.
  // Mirrors hippius-console's `deletingItemKeys` so the same row
  // can't be deleted twice, double-clicked, navigated into, or have
  // its action menu re-opened while the backend works through it.
  // The ref is the source of truth (read synchronously inside
  // callbacks); state is mirrored only to retrigger renders.
  const [deletingItemKeys, setDeletingItemKeys] = useState<string[]>([]);
  const deletingItemKeysRef = useRef<Set<string>>(new Set());

  const syncDeletingItemKeys = useCallback((nextKeys: Set<string>) => {
    deletingItemKeysRef.current = nextKeys;
    setDeletingItemKeys(Array.from(nextKeys));
  }, []);

  const addDeletingItems = useCallback(
    (items: FormattedUserFile[], parentPath: string) => {
      const nextKeys = new Set(deletingItemKeysRef.current);
      items.forEach((item) =>
        nextKeys.add(getDeletionItemKey(item, parentPath)),
      );
      syncDeletingItemKeys(nextKeys);
    },
    [syncDeletingItemKeys],
  );

  const removeDeletingItems = useCallback(
    (items: FormattedUserFile[], parentPath: string) => {
      const nextKeys = new Set(deletingItemKeysRef.current);
      items.forEach((item) =>
        nextKeys.delete(getDeletionItemKey(item, parentPath)),
      );
      syncDeletingItemKeys(nextKeys);
    },
    [syncDeletingItemKeys],
  );

  /**
   * Checks if `file` is currently mid-deletion. The lookup key combines
   * `label` + full relative path; folder rows must be passed the
   * `parentPath` they were rendered in so two folders that share a
   * basename in different locations don't disable each other.
   */
  const isItemDeleting = useCallback(
    (file: FormattedUserFile, parentPath: string) =>
      deletingItemKeysRef.current.has(getDeletionItemKey(file, parentPath)),
    // deletingItemKeys is in deps so consumers re-render when the set
    // changes; the ref read is intentional (it's always up-to-date).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deletingItemKeys],
  );

  const { mutate: deleteFiles, isPending: isDeleting } = useDeleteFile({
    files: filesToDelete,
  });

  // Delete in the row menu: to Trash at once, or the checkboxes with this row
  // ticked where the delete is permanent (`useDeleteMenuAction`).
  const { run: runDeleteMenu, labelFor: deleteMenuLabelFor } = useDeleteMenuAction();
  const handleDeleteFile = useCallback(
    (file: FormattedUserFile, parentSubFolderPath?: string) => {
      const parentPath = parentSubFolderPath ?? normalizedSubfolderPath;
      // Don't allow re-entering delete flow for a row that's already
      // mid-deletion — the action menu shouldn't get here anyway
      // because it disables the item, but guard defensively.
      if (isItemDeleting(file, parentPath)) return;
      // Annotate the row with its parent path so the selection
      // context can build a unique key for folders sharing a name. A
      // row in an expanded subtree passes its own folder.
      runDeleteMenu({
        ...file,
        parentRelativePath: file.isFolder ? parentPath : file.parentRelativePath,
      });
    },
    [isItemDeleting, normalizedSubfolderPath, runDeleteMenu],
  );

  // Select in the row menu, with the folder's place as above.
  const { selectFromMenu } = useFileSelection();
  const handleSelectRow = useCallback(
    (file: FormattedUserFile, parentSubFolderPath?: string) =>
      selectFromMenu({
        ...file,
        parentRelativePath: file.isFolder
          ? (parentSubFolderPath ?? normalizedSubfolderPath)
          : file.parentRelativePath,
      }),
    [selectFromMenu, normalizedSubfolderPath],
  );

  // Handle file deletion with captured files from confirmation dialog
  const handleDeleteSelectedFiles = useCallback(
    (capturedFiles: FormattedUserFile[], turnOffLinks?: string[][], mode?: DeleteMode) => {
      if (capturedFiles.length === 0) return;
      // Each file's links to turn off ("Also turn off its links"), kept
      // with the file through the filtering below.
      const links = turnOffLinks
        ? new Map(capturedFiles.map((f, i) => [f, turnOffLinks[i] ?? []] as const))
        : undefined;

      // Filter out anything already mid-deletion so a fast double-tap
      // can't queue the same delete twice.
      const fresh = capturedFiles.filter(
        (f) =>
          !deletingItemKeysRef.current.has(
            getDeletionItemKey(
              f,
              f.isFolder ? (f.parentRelativePath ?? "") : "",
            ),
          ),
      );
      if (fresh.length === 0) return;

      // Mark every targeted row as mid-deletion BEFORE kicking off
      // the mutation so the table re-renders with disabled state on
      // the very next paint. The parentPath here mirrors what the
      // row was rendered with so the key matches lookups in the
      // table body.
      fresh.forEach((f) => {
        const parentPath = f.isFolder ? (f.parentRelativePath ?? "") : "";
        addDeletingItems([f], parentPath);
      });

      setFilesToDelete(fresh);

      // setTimeout matches the pre-existing pattern: it lets the
      // useDeleteFile hook re-initialise with `filesToDelete`
      // before `deleteFiles` reads its mutation function.
      setTimeout(() => {
        deleteFiles({ turnOffLinks: links, mode }, {
          onSettled: () => {
            fresh.forEach((f) => {
              const parentPath = f.isFolder
                ? (f.parentRelativePath ?? "")
                : "";
              removeDeletingItems([f], parentPath);
            });
            setFilesToDelete([]);
          },
        });
      }, 100);
    },
    [deleteFiles, addDeletingItems, removeDeletingItems],
  );

  return {
    isDeleting,
    isItemDeleting,
    deleteMenuLabelFor,
    handleDeleteFile,
    handleSelectRow,
    handleDeleteSelectedFiles,
  };
}
