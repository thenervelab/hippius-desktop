import React, { useState, useEffect, useMemo } from "react";
import { isVersionGreaterOrEqual } from "@/lib/utils/versionCompare";
import { IconComponent } from "@/app/lib/types";
import { notificationCategoryLabel } from "@/app/lib/helpers/notificationCategories";
import { handleButtonLink } from "@/app/lib/utils/links";
import { ArrowUpCircle, ArrowDownCircle, Trash2, MoreVertical } from "lucide-react";
import TimeAgo from "react-timeago";
import NotificationContextMenu from "./NotificationContextMenu";
import { InView } from "react-intersection-observer";
import { useRouter } from "next/navigation";
import BasicMarkdown from "@/components/updater/BasicMarkdown";
import { getVersion } from "@tauri-apps/api/app";
import { cn, getFilePartsFromFileName, getFileTypeFromExtension } from "@/lib/utils";
import { getFileIcon, formatDisplayName } from "@/lib/utils/fileTypeUtils";
import { formatBytes } from "@/lib/utils/formatBytes";
import type { SyncedFileDetail } from "@/lib/hooks/useFilesNotification";
import { Button } from "@/components/ui/button";

export function parseFileDetails(type: string, releaseNotes: string): SyncedFileDetail[] {
  if (type !== "Files" || !releaseNotes) return [];
  try {
    const parsed = JSON.parse(releaseNotes);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Not JSON — fall through
  }
  return [];
}

/** A remote delete Rust marked as moved to Trash (`SyncedFileDetail.trashed`). */
export function isTrashedDetail(file: SyncedFileDetail): boolean {
  return file.action === "remote_delete" && file.trashed === true;
}

/** Money notifications wear a red badge, the rest a blue one. */
const WARNING_TYPES = new Set(["Subscription", "Balance", "Credits"]);

interface NotificationDetailViewProps {
  selectedNotification: {
    id?: number;
    icon: IconComponent;
    type: string;
    subType?: string;
    title: string;
    description: string;
    releaseNotes?: string;
    time: string | number;
    timestamp?: number;
    actionText?: string;
    actionLink?: string;
    unread?: boolean;
  } | null;
  onReadStatusChange?: (id: number, isUnread: boolean) => void;
}

const NotificationDetailView: React.FC<NotificationDetailViewProps> = ({
  selectedNotification,
  onReadStatusChange,
}) => {
  const router = useRouter();
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [currentVersion, setCurrentVersion] = useState<string>("");

  useEffect(() => {
    getVersion()
      .then(setCurrentVersion)
      .catch((err: unknown) =>
        console.warn("[NotificationDetailView] Failed to get app version:", err)
      );
  }, []);

  const fileSummary = useMemo(() => {
    if (!selectedNotification) return null;
    const releaseNotesText = selectedNotification.releaseNotes?.trim() ?? "";
    const fileDetails = parseFileDetails(selectedNotification.type, releaseNotesText);
    if (selectedNotification.type !== "Files" || fileDetails.length === 0) return null;
    const uploaded = fileDetails.filter((f) => f.action === "upload");
    const downloaded = fileDetails.filter((f) => f.action === "download");
    // A delete Rust marked as moved to Trash is counted apart: it can be
    // restored, so it must not read as deleted.
    const trashed = fileDetails.filter(isTrashedDetail);
    const deleted = fileDetails.filter(
      (f) => (f.action === "local_delete" || f.action === "remote_delete") && !isTrashedDetail(f)
    );
    return { uploaded, downloaded, trashed, deleted };
  }, [selectedNotification]);

  if (!selectedNotification) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <p className="text-body-03 text-drive-text-subtle">
          Select a notification to view details
        </p>
      </div>
    );
  }

  const {
    id,
    icon: Icon,
    type,
    subType,
    title,
    description,
    releaseNotes,
    time,
    timestamp,
    actionText,
    actionLink,
    unread = false,
  } = selectedNotification;

  const isUpdateNotification = type === "Hippius" && subType && actionLink === "Install Update";
  const isUpdateAlreadyInstalled =
    isUpdateNotification && currentVersion && isVersionGreaterOrEqual(currentVersion, subType);
  const shouldShowButton = actionText && !isUpdateAlreadyInstalled;

  const releaseNotesText = releaseNotes?.trim() ?? "";
  const hasReleaseNotes = releaseNotesText.length > 0;
  const fileDetails = parseFileDetails(type, releaseNotesText);
  const isFilesNotification = type === "Files" && fileDetails.length > 0;
  const hasRegularReleaseNotes = hasReleaseNotes && !isFilesNotification;
  const descriptionText = hasRegularReleaseNotes
    ? `${description}${description.endsWith(".") ? "" : "."} See what's new below.`
    : description;

  const iconBgClass = WARNING_TYPES.has(type) ? "bg-drive-danger" : "bg-drive-accent";

  const handleMoreClick = (e: React.MouseEvent) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    setContextMenu({ x: rect.right, y: rect.bottom });
  };

  const handleReadStatusToggle = () => {
    if (id && onReadStatusChange) {
      onReadStatusChange(id, !unread);
    }
  };

  const handleLinkClick = (e: React.MouseEvent) => {
    handleButtonLink(e, actionLink, router);
  };

  return (
    <InView triggerOnce>
      {({ ref }) => (
        <div ref={ref} className="flex flex-col h-full overflow-y-auto">
          {/* Header */}
          <div className="flex items-start gap-3 px-3 py-3 border-b border-drive-border flex-shrink-0">
            {/* Hippius-type notifications show the brand logo exactly as
                the top bar does — the bare blue mark, never on a filled
                blue circle. Every other type keeps its colored badge so
                its white glyph stays legible against the surface. */}
            {type === "Hippius" ? (
              <Icon className="size-9 flex-shrink-0" />
            ) : (
              <div
                className={cn("size-9 rounded-full flex items-center justify-center flex-shrink-0 overflow-hidden", iconBgClass)}
              >
                <Icon className="text-white size-5" />
              </div>
            )}

            <div className="flex flex-col flex-1 min-w-0">
              <p className="text-body-03 truncate text-drive-text">
                {notificationCategoryLabel(type)}
              </p>
              <p className="text-[13px] font-medium truncate text-drive-text-subtle">
                {title}
              </p>
            </div>

            <span className="text-[13px] font-medium flex-shrink-0 text-drive-text-subtle">
              {timestamp ? <TimeAgo date={timestamp} /> : time}
            </span>

            <button
              className="text-drive-text-subtle hover:text-drive-text p-1 rounded transition-colors flex-shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
              onClick={handleMoreClick}
              aria-label="More actions"
            >
              <MoreVertical className="size-4" />
            </button>
          </div>

          {/* Body */}
          <div className="px-6 py-[9px] flex flex-col gap-4 flex-1">
            <p className="text-body-03 break-words text-drive-text">
              {descriptionText}
            </p>

            {/* File details */}
            {isFilesNotification && fileSummary && (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {fileSummary.uploaded.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium bg-drive-banner-info-bg border-drive-banner-info-border text-drive-banner-info-text">
                      <ArrowUpCircle className="size-3.5" />
                      {fileSummary.uploaded.length} uploaded
                    </span>
                  )}
                  {fileSummary.downloaded.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium bg-drive-banner-success-bg border-drive-banner-success-border text-drive-banner-success-text">
                      <ArrowDownCircle className="size-3.5" />
                      {fileSummary.downloaded.length} downloaded
                    </span>
                  )}
                  {fileSummary.trashed.length > 0 && (
                    <span
                      data-testid="sync-summary-trashed"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium bg-drive-row-active border-drive-border text-drive-text-subtle"
                    >
                      <Trash2 className="size-3.5" />
                      {fileSummary.trashed.length} moved to Trash
                    </span>
                  )}
                  {fileSummary.deleted.length > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium bg-drive-banner-danger-bg border-drive-banner-danger-border text-drive-banner-danger-text">
                      <Trash2 className="size-3.5" />
                      {fileSummary.deleted.length} deleted
                    </span>
                  )}
                </div>

                <div className="max-h-[17.5rem] overflow-y-auto rounded-lg border border-drive-border divide-y divide-drive-border">
                  {fileDetails.map((file, index) => {
                    const { fileFormat } = getFilePartsFromFileName(file.fileName);
                    const fileType = getFileTypeFromExtension(fileFormat || null);
                    const { icon: FileIcon, color } = getFileIcon(fileType ?? undefined, false);
                    const isTrashed = isTrashedDetail(file);
                    const isDeleted = file.action === "local_delete" || file.action === "remote_delete";
                    const isUpload = file.action === "upload";
                    return (
                      <div
                        key={`${file.fileName}-${index}`}
                        className="flex items-center gap-3 px-3 py-2.5 bg-drive-surface hover:bg-drive-row-active transition-colors"
                      >
                        <div className="size-8 flex-shrink-0 flex items-center justify-center rounded-lg bg-drive-row-active">
                          <FileIcon className={cn("size-5", color)} />
                        </div>
                        <div className="flex flex-col justify-center min-w-0 flex-1">
                          <span className="text-body-03 truncate text-drive-text" title={file.fileName}>
                            {formatDisplayName(file.fileName)}
                          </span>
                          {file.totalBytes > 0 && (
                            <span className="text-body-04 text-drive-text-subtle">
                              {formatBytes(file.totalBytes)}
                            </span>
                          )}
                        </div>
                        <div className="flex-shrink-0">
                          {isTrashed ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-drive-row-active text-drive-text-subtle">
                              <Trash2 className="size-3" /> Moved to Trash
                            </span>
                          ) : isDeleted ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-drive-banner-danger-bg text-drive-banner-danger-text">
                              <Trash2 className="size-3" /> Deleted
                            </span>
                          ) : isUpload ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-drive-banner-info-bg text-drive-banner-info-text">
                              <ArrowUpCircle className="size-3" /> Uploaded
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-drive-banner-success-bg text-drive-banner-success-text">
                              <ArrowDownCircle className="size-3" /> Downloaded
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Release notes */}
            {hasRegularReleaseNotes && (
              <div className="max-h-[17.5rem] overflow-y-auto">
                <BasicMarkdown text={releaseNotesText} />
              </div>
            )}

            {/* Action buttons */}
            {shouldShowButton && (
              <div className="flex items-center gap-6 pt-2">
                <Button
                  variant="secondary"
                  size="auto"
                  className="px-[19px] py-2 text-[14px] font-medium tracking-[-0.28px]"
                  onClick={handleReadStatusToggle}
                >
                  {unread ? "Mark as read" : "Mark as unread"}
                </Button>
                <Button
                  variant="primaryLight"
                  size="auto"
                  className="px-[19px] py-2 text-[14px] font-medium tracking-[-0.28px]"
                  onClick={handleLinkClick}
                >
                  {actionText}
                </Button>
              </div>
            )}

            {!shouldShowButton && id && (
              <div className="flex items-center gap-6 pt-2">
                <Button
                  variant="secondary"
                  size="auto"
                  className="px-[19px] py-2 text-[14px] font-medium tracking-[-0.28px]"
                  onClick={handleReadStatusToggle}
                >
                  {unread ? "Mark as read" : "Mark as unread"}
                </Button>
              </div>
            )}
          </div>

          {contextMenu && (
            <NotificationContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              isUnread={unread}
              onClose={() => setContextMenu(null)}
              onToggleReadStatus={handleReadStatusToggle}
              notificationId={id}
              onArchived={() => setContextMenu(null)}
              onArchiveStart={() => {}}
            />
          )}
        </div>
      )}
    </InView>
  );
};

export default NotificationDetailView;
