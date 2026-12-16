import { useCallback, useEffect, useState } from "react";

const DEFAULT_COLUMN_WIDTHS = {
  name: 58,
  size: 10,
  date_uploaded: 18,
  type: 10,
  actions: 4,
};

/** Shared-drive listing: carve room for Added by between Size and Date.
 *  `added_by` ~17% ≈ console's `w-40` (10rem) so You/Owner/names and a
 *  middle-truncated ss58 aren't cramped; header "Added by" stays fully visible. */
const DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER = {
  name: 41,
  size: 10,
  added_by: 17,
  date_uploaded: 18,
  type: 10,
  actions: 4,
};

const MIN_COLUMN_WIDTHS = {
  name: 23,
  size: 8,
  added_by: 14,
  date_uploaded: 12,
  type: 8,
  actions: 4,
};

const normalizeBaseColumnWidths = (
  value: Record<string, number>,
  showUploadedBy: boolean,
) => {
  const defaults = showUploadedBy
    ? DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER
    : DEFAULT_COLUMN_WIDTHS;
  const merged = {
    ...defaults,
    ...value,
  };
  // An older build stored the checkbox column it added while selecting.
  delete (merged as Record<string, number | undefined>).selection;
  // Drop the legacy `folder` column from stored widths so users who already
  // had the column persisted in localStorage don't keep its slice after it's
  // been collapsed into the Name column.
  delete (merged as Record<string, number | undefined>).folder;
  if (!showUploadedBy) {
    delete (merged as Record<string, number | undefined>).added_by;
  }
  // Strip keys that are not part of this mode's defaults (e.g. a stored
  // Added by width when browsing an own drive).
  for (const key of Object.keys(merged)) {
    if (!(key in defaults)) {
      delete (merged as Record<string, number | undefined>)[key];
    }
  }
  const total = Object.values(merged).reduce((sum, width) => sum + width, 0);
  if (total <= 0) {
    return { ...defaults };
  }
  if (Math.abs(total - 100) < 0.5) {
    return merged;
  }
  const scale = 100 / total;
  return Object.fromEntries(
    Object.entries(merged).map(([key, width]) => [key, width * scale]),
  ) as Record<string, number>;
};

const getStoredBaseColumnWidths = (
  isRecentFiles: boolean,
  showUploadedBy: boolean,
): Record<string, number> => {
  const defaults = showUploadedBy
    ? DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER
    : DEFAULT_COLUMN_WIDTHS;
  if (typeof window === "undefined") return { ...defaults };
  try {
    // v5: the redesign's defaults, with room for a whole date at 1280 wide.
    const key = `filesTable_baseColumnWidths_v5_${isRecentFiles ? "recent" : "main"}`;
    const stored = localStorage.getItem(key);
    if (stored) {
      return normalizeBaseColumnWidths(JSON.parse(stored), showUploadedBy);
    }
    return { ...defaults };
  } catch {
    return { ...defaults };
  }
};

const saveBaseColumnWidths = (
  columnWidths: Record<string, number>,
  isRecentFiles: boolean,
) => {
  if (typeof window === "undefined") return;
  try {
    const key = `filesTable_baseColumnWidths_v5_${isRecentFiles ? "recent" : "main"}`;
    localStorage.setItem(key, JSON.stringify(columnWidths));
  } catch {}
};

/**
 * The table's column widths in percent: remembered per view and dragged by
 * the header edges.
 */
export function useColumnWidths({
  isRecentFiles,
  showUploadedBy,
}: {
  isRecentFiles: boolean;
  showUploadedBy: boolean;
}) {
  const [columnWidths, setColumnWidths] = useState(() =>
    getStoredBaseColumnWidths(isRecentFiles, showUploadedBy),
  );

  const [isResizing, setIsResizing] = useState(false);
  const [resizeData, setResizeData] = useState<{
    columnId: string;
    startX: number;
    startWidth: number;
    nextColumnId: string;
    nextStartWidth: number;
  } | null>(null);
  const [justResized, setJustResized] = useState(false);

  // Load base widths when file context or Added by visibility changes
  useEffect(() => {
    setColumnWidths(getStoredBaseColumnWidths(isRecentFiles, showUploadedBy));
  }, [isRecentFiles, showUploadedBy]);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      saveBaseColumnWidths(columnWidths, isRecentFiles);
    }, 300);
    return () => clearTimeout(timeoutId);
  }, [columnWidths, isRecentFiles]);

  const handleResizeStart = useCallback(
    (columnId: string, startX: number) => {
      const columnIds = Object.keys(columnWidths);
      const currentIndex = columnIds.indexOf(columnId);
      const nextColumnId = columnIds[currentIndex + 1];

      if (nextColumnId && columnId !== "actions") {
        setIsResizing(true);
        setResizeData({
          columnId,
          startX,
          startWidth: columnWidths[columnId],
          nextColumnId,
          nextStartWidth: columnWidths[nextColumnId],
        });
      }
    },
    [columnWidths],
  );

  const handleResizeMove = useCallback(
    (clientX: number) => {
      if (!resizeData || !isResizing) return;

      // Use requestAnimationFrame for smoother updates
      requestAnimationFrame(() => {
        const diff = clientX - resizeData.startX;
        // Increase sensitivity by using a more responsive calculation
        // Base the percentage on a standard table width for consistent feel
        const standardTableWidth = 1200; // Standard table width for calculation
        const sensitivity = 2.2; // Multiplier for increased responsiveness
        const diffPercent = (diff / standardTableWidth) * 100 * sensitivity;

        const proposedCurrentWidth = resizeData.startWidth + diffPercent;
        const proposedNextWidth = resizeData.nextStartWidth - diffPercent;

        const currentMinWidth =
          MIN_COLUMN_WIDTHS[
            resizeData.columnId as keyof typeof MIN_COLUMN_WIDTHS
          ] || 5;
        const nextMinWidth =
          MIN_COLUMN_WIDTHS[
            resizeData.nextColumnId as keyof typeof MIN_COLUMN_WIDTHS
          ] || 5;

        // Only apply minimum constraints if the proposed width would be below minimum
        const newCurrentWidth =
          proposedCurrentWidth < currentMinWidth
            ? currentMinWidth
            : Math.min(80, proposedCurrentWidth);
        const newNextWidth =
          proposedNextWidth < nextMinWidth
            ? nextMinWidth
            : Math.min(80, proposedNextWidth);

        // Only update if both columns respect their minimums
        if (
          newCurrentWidth >= currentMinWidth &&
          newNextWidth >= nextMinWidth
        ) {
          setColumnWidths((prev: Record<string, number>) => ({
            ...prev,
            [resizeData.columnId]: newCurrentWidth,
            [resizeData.nextColumnId]: newNextWidth,
          }));
        }
      });
    },
    [resizeData, isResizing],
  );
  const handleResizeEnd = useCallback(() => {
    setIsResizing(false);
    setResizeData(null);
    setJustResized(true);
    // Clear the flag after a short delay to allow normal clicking
    setTimeout(() => {
      setJustResized(false);
    }, 100);
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMouseMove = (e: MouseEvent) => handleResizeMove(e.clientX);
    const handleMouseUp = () => handleResizeEnd();

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizing, handleResizeMove, handleResizeEnd]);

  return { columnWidths, justResized, handleResizeStart };
}
