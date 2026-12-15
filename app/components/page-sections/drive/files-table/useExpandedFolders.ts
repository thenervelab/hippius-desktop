import { useCallback, useEffect, useState } from "react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";

/** Which folder rows are open in place, keyed by drive and path. */
export function useExpandedFolders({
  allFiles,
  normalizedSubfolderPath,
  searchTerm,
  activeFilterCount,
  isRecentFiles,
}: {
  allFiles: FormattedUserFile[];
  normalizedSubfolderPath: string;
  searchTerm: string | undefined;
  activeFilterCount: number | undefined;
  isRecentFiles: boolean;
}) {
  const getFolderKey = useCallback(
    (file: FormattedUserFile, basePath = normalizedSubfolderPath) => {
      const name = file.actualFileName || file.name;
      const relativePath = resolveRowRelativePath(basePath, name);
      return `${file.label ?? ""}::${relativePath}`;
    },
    [normalizedSubfolderPath],
  );

  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const toggleFolderExpanded = useCallback((folderKey: string) => {
    setExpandedFolders((previous) => ({
      ...previous,
      [folderKey]: !previous[folderKey],
    }));
  }, []);

  useEffect(() => {
    setExpandedFolders((previous) => {
      const validKeys = new Set(
        allFiles
          .filter((file) => file.isFolder)
          .map((file) => getFolderKey(file)),
      );
      const nextEntries = Object.entries(previous).filter(([key]) =>
        validKeys.has(key),
      );
      return Object.fromEntries(nextEntries);
    });
  }, [allFiles, getFolderKey]);

  useEffect(() => {
    setExpandedFolders({});
  }, [searchTerm, activeFilterCount, normalizedSubfolderPath, isRecentFiles]);

  /** Open a folder row that is closed (hovered mid-drag). */
  const expandFolder = (file: FormattedUserFile) => {
    const key = getFolderKey(file);
    setExpandedFolders((previous) => (previous[key] ? previous : { ...previous, [key]: true }));
  };

  return { expandedFolders, getFolderKey, toggleFolderExpanded, expandFolder };
}
