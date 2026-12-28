"use client";

import { createPortal } from "react-dom";
import { RotateCcw, Trash2, X } from "lucide-react";

import { SelectionToolbarButton } from "@/components/page-sections/drive/SelectionToolbar";
import { useDockSelection } from "@/components/page-sections/drive/SelectionToolbarSlot";
import { formatBytes } from "@/lib/utils/formatBytes";
import type { TrashRow } from "@/app/lib/tauri/trash";
import { DELETE_FOREVER_BUTTON } from "@/app/lib/trash/copy";

import { NO_DELETE_REASON } from "./TrashTable";

/**
 * What is picked in Trash and what can be done with it, drawn on the panel's
 * own title line while rows are selected, as on the Files page. Renders
 * nothing outside a `SelectionToolbarProvider`.
 */
export default function TrashSelectionToolbar({
  rows,
  busy,
  onClear,
  onRestore,
  onDeleteForever,
}: {
  rows: TrashRow[];
  busy: boolean;
  onClear: () => void;
  onRestore: (rows: TrashRow[]) => void;
  onDeleteForever: (rows: TrashRow[]) => void;
}) {
  const slot = useDockSelection(rows.length > 0);
  if (!slot?.host || rows.length === 0) return null;
  const bytes = rows.reduce((sum, r) => sum + r.totalBytes, 0);
  const cannotDelete = rows.some((r) => !r.canDeleteForever);
  return createPortal(
    <div role="toolbar" aria-label="Selected items" className="flex h-full min-w-0 items-center gap-3 pl-5 pr-2.5">
      <div role="status" className="flex min-w-0 items-center gap-2.5 whitespace-nowrap">
        <span className="text-[18px] font-medium leading-8 text-drive-text">{rows.length} selected</span>
        {bytes > 0 ? <span className="truncate text-body-03 text-drive-text-subtle">{formatBytes(bytes)}</span> : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-3">
        <SelectionToolbarButton icon={<X className="size-4" />} label="Clear selection" onClick={onClear} disabled={busy} />
        <SelectionToolbarButton
          icon={<RotateCcw className="size-4" />}
          label="Restore"
          onClick={() => onRestore(rows)}
          disabled={busy}
        />
        <SelectionToolbarButton
          icon={<Trash2 className="size-4" />}
          label={DELETE_FOREVER_BUTTON}
          onClick={() => onDeleteForever(rows)}
          disabled={busy || cannotDelete}
          title={cannotDelete ? NO_DELETE_REASON : undefined}
        />
      </div>
    </div>,
    slot.host,
  );
}
