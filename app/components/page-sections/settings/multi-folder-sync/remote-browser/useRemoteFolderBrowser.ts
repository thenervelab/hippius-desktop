import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SortingState } from "@tanstack/react-table";
import { toast } from "sonner";

import type { RemoteFolder } from "@/app/lib/types/sync-folder";
import type { ExcludePatternEntry } from "@/lib/types/excludePattern";

import { initialSelection } from "../exclusionSelection";
import {
  buildTree,
  findNode,
  getAllLeaves,
  type RemoteFileInfo,
  type TreeNode,
} from "./remoteTree";

/**
 * What is ticked in a drive's files, and where in them the dialog is. A drive
 * synced here starts from its exclusions and saves them (`apply_sync_selection`);
 * one only on the server hands the unticked paths to the sync that follows.
 */
export function useRemoteFolderBrowser({
  open,
  onClose,
  folder,
  accountId,
  onSyncSelected,
  isLocal,
}: {
  open: boolean;
  onClose: () => void;
  folder: RemoteFolder;
  accountId: string;
  onSyncSelected: (folder: RemoteFolder, excludedPaths: string[]) => void;
  isLocal: boolean;
}) {
  const [files, setFiles] = useState<RemoteFileInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [isApplying, setIsApplying] = useState(false);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [sorting, setSorting] = useState<SortingState>([]);
  // Bumped to read the folder again after a failure.
  const [attempt, setAttempt] = useState(0);

  // Start over when the dialog opens, or tries again.
  useEffect(() => {
    if (!open) return;
    setFiles([]);
    setSelected(new Set());
    setFilter("");
    setError(null);
    setCurrentPath("");
    setSorting([]);

    let cancelled = false;
    setIsLoading(true);

    const fetchFiles = invoke<RemoteFileInfo[]>("list_remote_folder_files", {
      accountId,
      label: folder.folderName,
    });

    const fetchExclusions = isLocal
      ? invoke<ExcludePatternEntry[]>("list_exclude_patterns", {
          label: folder.folderName,
        })
      : Promise.resolve([] as ExcludePatternEntry[]);

    Promise.all([fetchFiles, fetchExclusions])
      .then(([result, exclusions]) => {
        if (cancelled) return;
        setFiles(result);
        setSelected(
          initialSelection(
            result.map((f) => f.path),
            exclusions,
          ),
        );
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to list remote files:", err);
        setError(
          typeof err === "string" ? err : "Failed to load remote files"
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, accountId, folder.folderName, isLocal, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // ── Derived data ───────────────────────────────────────────────────────

  const tree = useMemo(() => buildTree(files), [files]);

  const allPaths = useMemo(
    () => new Set(files.map((f) => f.path)),
    [files]
  );

  const currentFolderNode = useMemo(() => {
    if (!currentPath) {
      return {
        name: folder.folderName,
        path: "",
        isFolder: true,
        size_bytes: 0,
        timestamp: 0,
        typeLabel: "Folder",
        children: tree,
      } as TreeNode;
    }
    return findNode(tree, currentPath);
  }, [tree, currentPath, folder.folderName]);

  const visibleEntries = useMemo(() => {
    const entries = currentFolderNode?.children ?? [];
    if (!filter.trim()) return entries;
    const lower = filter.toLowerCase();
    return entries.filter((n) => n.name.toLowerCase().includes(lower));
  }, [currentFolderNode, filter]);

  const selectedCount = selected.size;
  const totalCount = files.length;
  const selectedSize = useMemo(
    () =>
      files
        .filter((f) => selected.has(f.path))
        .reduce((sum, f) => sum + f.size_bytes, 0),
    [files, selected]
  );

  const breadcrumbSegments = useMemo(() => {
    if (!currentPath) return [] as { name: string; path: string }[];
    const parts = currentPath.split("/").filter(Boolean);
    return parts.map((name, i) => ({
      name,
      path: parts.slice(0, i + 1).join("/"),
    }));
  }, [currentPath]);

  // ── Handlers ───────────────────────────────────────────────────────────

  const handleSelectAll = useCallback(() => {
    setSelected(new Set(allPaths));
  }, [allPaths]);

  const handleDeselectAll = useCallback(() => {
    setSelected(new Set());
  }, []);

  const handleToggleNode = useCallback((node: TreeNode) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const leaves = getAllLeaves(node);
      const allChecked =
        leaves.length > 0 && leaves.every((l) => next.has(l.path));
      if (allChecked) {
        for (const l of leaves) next.delete(l.path);
      } else {
        for (const l of leaves) next.add(l.path);
      }
      return next;
    });
  }, []);

  const handleEnterFolder = useCallback((node: TreeNode) => {
    if (!node.isFolder) return;
    setCurrentPath(node.path);
    setFilter("");
  }, []);

  const handleBreadcrumbClick = useCallback((path: string) => {
    setCurrentPath(path);
    setFilter("");
  }, []);

  const handleSyncSelected = useCallback(async () => {
    if (isLocal) {
      setIsApplying(true);
      try {
        const excludedPaths = files
          .filter((f) => !selected.has(f.path))
          .map((f) => f.path);
        const includedPaths = files
          .filter((f) => selected.has(f.path))
          .map((f) => f.path);

        await invoke("apply_sync_selection", {
          label: folder.folderName,
          include: includedPaths,
          exclude: excludedPaths,
        });

        toast.success("Sync selection updated");
        onClose();
      } catch (err) {
        console.error("Failed to apply selection:", err);
        toast.error("Failed to update sync selection");
      } finally {
        setIsApplying(false);
      }
    } else {
      const excludedPaths = files
        .filter((f) => !selected.has(f.path))
        .map((f) => f.path);
      onSyncSelected(folder, excludedPaths);
    }
  }, [files, selected, folder, onSyncSelected, isLocal, onClose]);

  const handleClose = useCallback(() => {
    if (isApplying) return;
    onClose();
  }, [isApplying, onClose]);

  return {
    isLoading,
    error,
    retry,
    selected,
    selectedCount,
    selectedSize,
    totalCount,
    filter,
    setFilter,
    isApplying,
    currentPath,
    breadcrumbSegments,
    visibleEntries,
    sorting,
    setSorting,
    handleSelectAll,
    handleDeselectAll,
    handleToggleNode,
    handleEnterFolder,
    handleBreadcrumbClick,
    handleSyncSelected,
    handleClose,
  };
}
