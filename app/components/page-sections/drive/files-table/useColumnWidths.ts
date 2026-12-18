import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type FileTableColumnId = "name" | "location" | "size" | "added_by" | "date_uploaded" | "actions";

/**
 * The columns in the order they are drawn: Location on a list that mixes
 * drives (Starred), right after the name as on Drive web, and Added by in a
 * shared drive.
 */
const COLUMNS: readonly FileTableColumnId[] = ["name", "location", "size", "added_by", "date_uploaded", "actions"];

const columnSets = new Map<string, readonly FileTableColumnId[]>();

/** One array per combination, so a caller can keep it in a dependency list. */
export function fileTableColumnIds(showUploadedBy: boolean, showLocation = false): readonly FileTableColumnId[] {
  const key = `${showUploadedBy}:${showLocation}`;
  let ids = columnSets.get(key);
  if (!ids) {
    ids = COLUMNS.filter(
      (id) => (id !== "added_by" || showUploadedBy) && (id !== "location" || showLocation),
    );
    columnSets.set(key, ids);
  }
  return ids;
}

/** The columns that can be dragged, and how far. The name takes the rest. */
const MIN_PX: Partial<Record<FileTableColumnId, number>> = {
  name: 200,
  location: 88,
  size: 72,
  added_by: 88,
  date_uploaded: 104,
};
const MAX_PX = 480;

type ColumnWidths = Partial<Record<FileTableColumnId, number>>;

/** Pixels, and only the columns somebody dragged: older keys held a percentage of every column. */
const STORAGE_KEY = "filesTable_columnPx_v6";

const readStored = (): ColumnWidths => {
  if (typeof window === "undefined") return {};
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (!stored || typeof stored !== "object") return {};
    const out: ColumnWidths = {};
    for (const id of ["location", "size", "added_by", "date_uploaded"] as const) {
      const px = (stored as Record<string, unknown>)[id];
      if (typeof px === "number" && Number.isFinite(px)) {
        out[id] = Math.min(MAX_PX, Math.max(MIN_PX[id] ?? 0, px));
      }
    }
    return out;
  } catch {
    return {};
  }
};

const store = (widths: ColumnWidths) => {
  try {
    if (Object.keys(widths).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // A private window has nowhere to remember it.
  }
};

/**
 * What dragging the line after `column` by `dx` does: that column and the one
 * after it trade room, each down to its least width. Returns the new widths of
 * the two, or null when there is no column after it.
 */
export function dragColumns(
  columns: readonly FileTableColumnId[],
  start: Readonly<Record<string, number>>,
  column: FileTableColumnId,
  dx: number,
): ColumnWidths | null {
  const next = columns[columns.indexOf(column) + 1];
  if (!next || next === "actions") return null;
  const room = (id: FileTableColumnId) => Math.max(0, (start[id] ?? 0) - (MIN_PX[id] ?? 0));
  const by = Math.min(room(next), Math.max(-room(column), dx));
  const out: ColumnWidths = {};
  // The name has no width of its own; it takes what the others leave.
  if (column !== "name") out[column] = Math.round((start[column] ?? 0) + by);
  out[next] = Math.round((start[next] ?? 0) - by);
  return out;
}

/**
 * The column widths somebody chose, remembered on this computer. A column
 * nobody dragged has none, and keeps the design's.
 */
export function useColumnWidths({
  showUploadedBy,
  showLocation = false,
}: {
  showUploadedBy: boolean;
  showLocation?: boolean;
}) {
  const columnIds = fileTableColumnIds(showUploadedBy, showLocation);
  const [widths, setWidths] = useState<ColumnWidths>(readStored);
  const [justResized, setJustResized] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  useEffect(() => {
    if (!justResized) return;
    const timer = setTimeout(() => setJustResized(false), 100);
    return () => clearTimeout(timer);
  }, [justResized]);

  const handleResizeStart = useCallback(
    (columnId: string, startX: number, heading: HTMLElement | null) => {
      const cells = heading?.closest("tr")?.children;
      if (!cells) return;
      const start: Record<string, number> = {};
      columnIds.forEach((id, i) => {
        start[id] = (cells[i] as HTMLElement | undefined)?.offsetWidth ?? 0;
      });
      let latest: ColumnWidths | null = null;
      const onMove = (event: MouseEvent) => {
        const changed = dragColumns(columnIds, start, columnId as FileTableColumnId, event.clientX - startX);
        if (!changed) return;
        latest = changed;
        setWidths((current) => ({ ...current, ...changed }));
      };
      const onUp = () => {
        stop.current?.();
        if (!latest) return;
        setWidths((current) => {
          store(current);
          return current;
        });
        // The click that ends a drag lands on the heading and must not sort.
        setJustResized(true);
      };
      stop.current = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        stop.current = null;
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [columnIds],
  );

  // Added by's and Location's own widths only where those columns are.
  const shown = useMemo(() => {
    const rest = { ...widths };
    if (!showUploadedBy) delete rest.added_by;
    if (!showLocation) delete rest.location;
    return rest;
  }, [widths, showUploadedBy, showLocation]);

  return { columnIds, widths: shown, justResized, handleResizeStart };
}
