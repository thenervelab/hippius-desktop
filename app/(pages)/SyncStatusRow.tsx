import React, { memo } from "react";
import { FolderOpen } from "lucide-react";

import IconButton from "@/components/ui/IconButton";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import StatusPill, { type StatusPillState } from "@/components/ui/StatusPill";
import {
  cn,
  getFilePartsFromFileName,
  getFileTypeFromExtension,
} from "@/lib/utils";

import type { FileProgress } from "../lib/types/syncSnapshot";
import { getFileIcon } from "../lib/utils/fileTypeUtils";
import { getFileSizeText, isDeletedRow } from "./syncStatusText";

interface SyncFileItemProps {
  file: FileProgress;
  /** True when Rust flagged this row's failure as self-resolving. Passed in
   * rather than derived here: the classification is Rust's (the reason string
   * is display copy, not a contract), and the row only joins by path. */
  isRetrying?: boolean;
  /** Open the folder this file is in (Drive, or Captures for a capture). Absent: no button. */
  onShowInFolder?: (file: FileProgress) => void;
}

/** The row's pill. The design draws percent, Pending, Synced and Error; the other states reuse those looks with their own word. */
function getRowPill(
  file: FileProgress,
  isRetrying: boolean,
): { state: StatusPillState; label?: string } {
  switch (file.status) {
    case "completed":
      if (isDeletedRow(file)) return { state: { kind: "synced" }, label: "Deleted" };
      return { state: { kind: "synced" } };
    case "error":
      // A failure the engine resolves by itself on the next cycle is amber,
      // not red: red tells the user to act, and there is nothing to do here.
      return isRetrying
        ? { state: { kind: "pending" }, label: "Retrying" }
        : { state: { kind: "error" } };
    case "inProgress":
      return { state: { kind: "progress", percent: file.progressPercent } };
    case "encrypting":
      return {
        state: { kind: "progress", percent: file.progressPercent },
        label: "Encrypting",
      };
    case "decrypting":
      return {
        state: { kind: "progress", percent: file.progressPercent },
        label: "Decrypting",
      };
    default:
      return { state: { kind: "pending" } };
  }
}

/** The line under the name: why it failed, Rust's word for the row, or its size. */
function RowDetail({ file }: { file: FileProgress }) {
  // Trim so a blank reason falls back to the size. Rust always sends
  // non-blank copy, but stay defensive.
  const errorReason = file.status === "error" ? file.error?.trim() : undefined;
  if (errorReason) {
    return (
      <p className="col-span-2 col-start-2 line-clamp-2 break-words text-body-04 text-drive-danger">
        {errorReason}
      </p>
    );
  }

  const size = file.note ? null : getFileSizeText(file);
  if (!file.note && !size) return null;

  return (
    <p className="col-span-2 col-start-2 truncate text-body-04 tabular-nums text-drive-text/50">
      {file.note}
      {size?.done != null && (
        <>
          <span className={cn(size.done !== "0" && "text-drive-text")}>
            {size.done}
          </span>
          /
        </>
      )}
      {size?.total}
    </p>
  );
}

const SyncFileItem = memo<SyncFileItemProps>(
  function SyncFileItem({ file, isRetrying = false, onShowInFolder }) {
    const { fileFormat } = getFilePartsFromFileName(file.fileName);
    const fileType = getFileTypeFromExtension(fileFormat || null);
    const { icon: Icon, color } = getFileIcon(
      fileType ? fileType : undefined,
      false,
    );
    const pill = getRowPill(file, isRetrying);

    return (
      <div
        role="listitem"
        data-file-item
        data-testid="file-item"
        className="group grid shrink-0 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-[5px] gap-y-[3px] py-[3px]"
      >
        <Icon aria-hidden className={cn("size-5 shrink-0", color)} />

        <MiddleTruncatedName
          name={file.fileName}
          className="text-body-03 text-drive-text"
        />

        <div className="flex items-center gap-1">
          {onShowInFolder && !isDeletedRow(file) && (
            <IconButton
              label={`Show ${file.fileName} in its folder`}
              title="Show in folder"
              size="xs"
              onClick={() => onShowInFolder(file)}
              className="-my-1 size-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 [&>svg]:size-3.5"
            >
              <FolderOpen />
            </IconButton>
          )}
          <StatusPill state={pill.state} label={pill.label} />
        </div>

        <RowDetail file={file} />
      </div>
    );
  },
  (previous, next) => {
    const previousFile = previous.file;
    const nextFile = next.file;

    return (
      // Which file the row is: Show in folder opens it by drive and path.
      previousFile.label === nextFile.label &&
      previousFile.path === nextFile.path &&
      previousFile.status === nextFile.status &&
      previousFile.progressPercent === nextFile.progressPercent &&
      previousFile.bytesTransferred === nextFile.bytesTransferred &&
      previousFile.bytesEncrypted === nextFile.bytesEncrypted &&
      previousFile.action === nextFile.action &&
      previousFile.fileName === nextFile.fileName &&
      previousFile.totalBytes === nextFile.totalBytes &&
      previousFile.error === nextFile.error &&
      previousFile.note === nextFile.note &&
      // Without this the row keeps its stale badge: the file fields are
      // identical across the frame where Rust first flags it as retrying.
      previous.isRetrying === next.isRetrying &&
      previous.onShowInFolder === next.onShowInFolder
    );
  },
);

export default SyncFileItem;
