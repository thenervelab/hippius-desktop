import { useCallback, useEffect, useState } from "react";

// Default widths when NOT in selection mode (no selection column)
const DEFAULT_COLUMN_WIDTHS_NO_SELECTION = {
  name: 58,
  size: 12,
  date_uploaded: 15,
  type: 10,
  actions: 5,
};

/** Shared-drive listing: carve room for Added by between Size and Date.
 *  `added_by` ~18% ≈ console's `w-40` (10rem) so You/Owner/names and a
 *  middle-truncated ss58 aren't cramped; header "Added by" stays fully visible. */
const DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER = {
  name: 42,
  size: 11,
  added_by: 18,
  date_uploaded: 14,
  type: 10,
  actions: 5,
};

const MIN_COLUMN_WIDTHS = {
  selection: 10,
  name: 23,
  size: 10,
  added_by: 14,
  date_uploaded: 14,
  type: 10,
  actions: 5,
};

const normalizeBaseColumnWidths = (
  value: Record<string, number>,
  showUploadedBy: boolean,
) => {
  const defaults = showUploadedBy
    ? DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER
    : DEFAULT_COLUMN_WIDTHS_NO_SELECTION;
  const merged = {
    ...defaults,
    ...value,
  };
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

// Store the "base" column widths (without selection column) to preserve user preferences
const getStoredBaseColumnWidths = (
  isRecentFiles: boolean,
  showUploadedBy: boolean,
) => {
  const defaults = showUploadedBy
    ? DEFAULT_COLUMN_WIDTHS_WITH_UPLOADER
    : DEFAULT_COLUMN_WIDTHS_NO_SELECTION;
  if (typeof window === "undefined") return { ...defaults };
  try {
    // v3: wider Added by default (was 14% in v2 — too narrow for ss58).
    const key = `filesTable_baseColumnWidths_v3_${isRecentFiles ? "recent" : "main"}`;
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
    // Remove selection column before saving as base widths
    const baseWidths = { ...columnWidths };
    delete baseWidths.selection;

    const key = `filesTable_baseColumnWidths_v3_${isRecentFiles ? "recent" : "main"}`;
    localStorage.setItem(key, JSON.stringify(baseWidths));
  } catch {}
};

// Convert base widths to selection mode or normal mode
const convertBaseWidthsToMode = (
  baseWidths: Record<string, number>,
  isSelectionMode: boolean,
) => {
  if (!isSelectionMode) {
    return baseWidths;
  }

  // Convert to selection mode - scale down to make room for selection column
  const selectionColumnWidth = 5;
  const availableWidthForOthers = 100 - selectionColumnWidth;
  const currentTotal = Object.values(baseWidths).reduce(
    (sum, width) => sum + width,
    0,
  );
  const scaleFactor = availableWidthForOthers / currentTotal;

  const selectionModeWidths: Record<string, number> = {};
  Object.keys(baseWidths).forEach((key) => {
    selectionModeWidths[key] = baseWidths[key] * scaleFactor;
  });
  selectionModeWidths.selection = selectionColumnWidth;

  return selectionModeWidths;
};

/**
 * The table's column widths in percent: remembered per view, dragged by the
 * header edges, and rescaled when the checkbox column comes and goes.
 */
export function useColumnWidths({
  isRecentFiles,
  showUploadedBy,
  isSelectionMode,
}: {
  isRecentFiles: boolean;
  showUploadedBy: boolean;
  isSelectionMode: boolean;
}) {
  const [columnWidths, setColumnWidths] = useState(() => {
    const baseWidths = getStoredBaseColumnWidths(
      isRecentFiles,
      showUploadedBy,
    );
    return convertBaseWidthsToMode(baseWidths, isSelectionMode);
  });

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
    const baseWidths = getStoredBaseColumnWidths(
      isRecentFiles,
      showUploadedBy,
    );
    const newWidths = convertBaseWidthsToMode(baseWidths, isSelectionMode);
    setColumnWidths(newWidths);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRecentFiles, showUploadedBy]);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      saveBaseColumnWidths(columnWidths, isRecentFiles);
    }, 300);
    return () => clearTimeout(timeoutId);
  }, [columnWidths, isRecentFiles]);

  // Handle smooth transition when entering/exiting selection mode
  const [prevSelectionMode, setPrevSelectionMode] = useState(isSelectionMode);

  useEffect(() => {
    if (prevSelectionMode !== isSelectionMode) {
      setPrevSelectionMode(isSelectionMode);

      setColumnWidths((prevWidths: Record<string, number>) => {
        // Get the base widths (without selection column) from current widths
        const baseWidths = { ...prevWidths };
        delete baseWidths.selection;

        // If we have selection column currently, convert back to base proportions
        if (prevWidths.selection) {
          const currentTotal = Object.values(baseWidths).reduce(
            (sum, width) => sum + width,
            0,
          );
          const scaleFactor = 100 / currentTotal;
          Object.keys(baseWidths).forEach((key) => {
            baseWidths[key] = baseWidths[key] * scaleFactor;
          });
        }

        // Convert base widths to the new mode
        return convertBaseWidthsToMode(baseWidths, isSelectionMode);
      });
    }
  }, [isSelectionMode, prevSelectionMode]);

  const handleResizeStart = useCallback(
    (columnId: string, startX: number) => {
      const columnIds = Object.keys(columnWidths);
      const currentIndex = columnIds.indexOf(columnId);
      const nextColumnId = columnIds[currentIndex + 1];

      if (
        nextColumnId &&
        columnId !== "actions" &&
        columnId !== "selection"
      ) {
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
