import React, { memo } from "react";
import { FolderOpen } from "lucide-react";

import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import {
  cn,
  getFilePartsFromFileName,
  getFileTypeFromExtension,
} from "@/lib/utils";

import type { FileProgress } from "../lib/types/syncSnapshot";
import { getFileIcon } from "../lib/utils/fileTypeUtils";
import SyncQueueOverallProgress from "./SyncQueueOverallProgress";
import { getFileMetaText } from "./syncStatusText";

interface SyncFileItemProps {
  file: FileProgress;
  /** True when Rust flagged this row's failure as self-resolving. Passed in
   * rather than derived here: the classification is Rust's (the reason string
   * is display copy, not a contract), and the row only joins by path. */
  isRetrying?: boolean;
  /** Open the folder this file is in (Drive, or Captures for a capture). Absent: no button. */
  onShowInFolder?: (file: FileProgress) => void;
}

type SyncFileStatusBadgeVariant =
  | "progress"
  | "pending"
  | "success"
  | "error"
  // A failure the engine resolves by itself on the next cycle. Amber, not red:
  // red tells the user to act, and there is nothing here for them to do.
  | "retrying"
  | "active"
  | "neutral";

interface SyncFileStatusDotProps {
  outerColor: string;
  innerColor: string;
  outerOpacity?: number;
}

interface SyncFileStatusBadgeProps {
  variant: SyncFileStatusBadgeVariant;
  label: string;
  percentage?: number;
}

function SyncFileStatusDot({
  outerColor,
  innerColor,
  outerOpacity = 1,
}: SyncFileStatusDotProps) {
  return (
    <div
      className="size-[8px] shrink-0 rounded-full flex items-center justify-center"
      style={{ backgroundColor: outerColor, opacity: outerOpacity }}
      aria-hidden="true"
    >
      <div
        className="size-[4px] rounded-full"
        style={{ backgroundColor: innerColor }}
      />
    </div>
  );
}

function SyncFileStatusBadge({
  variant,
  label,
  percentage,
}: SyncFileStatusBadgeProps) {
  const baseClasses =
    "inline-flex shrink-0 items-center justify-center rounded-[27.518px] bg-[#efefef] text-[#0a0a0a] dark:bg-white/20 dark:text-white gap-[3px] px-[6px] py-[3px]";

  let icon: React.ReactNode;

  if (variant === "progress") {
    icon = (
      <SyncQueueOverallProgress
        percentage={percentage ?? null}
        tone="progress"
        showLabel={false}
        size="xs"
      />
    );
  } else if (variant === "success") {
    icon = <SyncFileStatusDot outerColor="#D1FADF" innerColor="#04C870" />;
  } else if (variant === "error") {
    icon = <SyncFileStatusDot outerColor="#FF6D6133" innerColor="#FF6D61" />;
  } else if (variant === "retrying") {
    icon = <SyncFileStatusDot outerColor="#FAEED1" innerColor="#FEB101" />;
  } else if (variant === "active") {
    icon = <SyncFileStatusDot outerColor="#D3DFF8" innerColor="#3167DD" />;
  } else if (variant === "neutral") {
    icon = <SyncFileStatusDot outerColor="#FEE4E2" innerColor="#F04438" />;
  } else {
    icon = <SyncFileStatusDot outerColor="#FAEED1" innerColor="#FEB101" />;
  }

  return (
    <span
      className={cn(
        baseClasses,
        "text-[10px] font-medium leading-none tracking-[-0.2px]",
      )}
    >
      {icon}
      <span className="font-geist text-[8px] font-semibold leading-none tracking-[-0.1348px]">
        {label}
      </span>
    </span>
  );
}

const SyncFileItem = memo<SyncFileItemProps>(
  function SyncFileItem({ file, isRetrying = false, onShowInFolder }) {
    const isCompleted = file.status === "completed";
    const isDeleted =
      isCompleted &&
      (file.action === "local_delete" || file.action === "remote_delete");
    const isError = file.status === "error";
    // Trim to undefined (not "") so a blank reason falls back to the size meta
    // via `??`. Rust always sends non-blank copy, but stay defensive.
    const errorReason = (isError && file.error?.trim()) || undefined;
    const isEncrypting = file.status === "encrypting";
    const isDecrypting = file.status === "decrypting";
    const isInProgress = file.status === "inProgress";
    const { fileFormat } = getFilePartsFromFileName(file.fileName);
    const fileType = getFileTypeFromExtension(fileFormat || null);
    const { icon: Icon, color } = getFileIcon(
      fileType ? fileType : undefined,
      false,
    );

    let pillText = "Pending";
    let badgeVariant: SyncFileStatusBadgeVariant = "pending";

    if (isDeleted) {
      pillText = "Deleted";
      badgeVariant = "neutral";
    } else if (isCompleted) {
      pillText = file.action === "download" ? "Downloaded" : "Synced";
      badgeVariant = "success";
    } else if (isError) {
      pillText = isRetrying ? "Retrying" : "Error";
      badgeVariant = isRetrying ? "retrying" : "error";
    } else if (isInProgress) {
      pillText = `${file.progressPercent}%`;
      badgeVariant = "progress";
    } else if (isEncrypting) {
      pillText = "Encrypting";
      badgeVariant = "active";
    } else if (isDecrypting) {
      pillText = "Decrypting";
      badgeVariant = "active";
    }

    return (
      <div className="w-full py-[3px]" data-file-item data-testid="file-item">
        <div className="flex min-w-0 flex-col gap-[4px]">
          <div className="flex items-center gap-[6px]">
            <div className="flex size-4 shrink-0 items-center justify-center rounded-[4px]">
              <Icon className={cn("size-4", color)} />
            </div>

            <MiddleTruncatedName
              name={file.fileName}
              className="block min-w-0 flex-1 text-[12px] font-medium leading-none tracking-[-0.24px] text-[#0a0a0a] dark:text-white font-geist"
            />
            {onShowInFolder && !isDeleted && (
              <button
                type="button"
                aria-label={`Show ${file.fileName} in its folder`}
                title="Show in folder"
                onClick={(event) => {
                  event.stopPropagation();
                  onShowInFolder(file);
                }}
                className="-my-0.5 grid size-5 shrink-0 place-items-center rounded-[4px] text-grey-10/50 hover:bg-[#000]/5 hover:text-grey-10 dark:text-white/50 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <FolderOpen className="size-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-end justify-between gap-2 font-geist">
            {/* Error rows surface the *why* (Rust-authored reason from the
                snapshot's `error` field) in red instead of the byte size; it
                may wrap to two lines, with the "Error" badge staying bottom-
                aligned. All other rows keep the size meta. */}
            <span
              className={cn(
                "min-w-0 text-[10px] font-medium tracking-[-0.2px]",
                errorReason
                  ? "leading-[1.3] text-error-50 line-clamp-2 break-words"
                  : "leading-none text-grey-10/50 dark:text-white/50",
              )}
            >
              {/* Rust's word for the row ("Backing up to Drive"), when it has one. */}
              {errorReason ?? file.note ?? getFileMetaText(file)}
            </span>

            <SyncFileStatusBadge
              variant={badgeVariant}
              label={pillText}
              percentage={isInProgress ? file.progressPercent : undefined}
            />
          </div>
        </div>
      </div>
    );
  },
  (previous, next) => {
    const previousFile = previous.file;
    const nextFile = next.file;

    return (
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
