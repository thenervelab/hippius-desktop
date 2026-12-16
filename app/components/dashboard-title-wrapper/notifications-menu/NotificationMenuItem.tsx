"use client";

import React, { useState, useEffect } from "react";
import TimeAgo from "react-timeago";
import { cn } from "@/app/lib/utils";
import { Icons } from "@/components/ui";
import NotificationContextMenu from "@/components/page-sections/notifications/NotificationContextMenu";
import { useSetAtom } from "jotai";
import { refreshUnreadCountAtom } from "@/components/page-sections/notifications/notificationStore";
import { useNotifications } from "@/lib/hooks/useNotifications";
import { getVersion } from "@tauri-apps/api/app";
import { isVersionGreaterOrEqual } from "@/lib/utils/versionCompare";
import { IconComponent } from "@/app/lib/types";
import { deleteNotification } from "@/app/lib/helpers/notificationsDb";

/** The line and dot beside an unread notification: red for money, blue for the rest. */
const WARNING_TYPES = new Set(["Subscription", "Balance", "Credits"]);

interface NotificationItemProps {
  id?: number;
  icon: IconComponent;
  notificationType: string;
  notificationSubType?: string;
  /** The event ("Sync finished"). */
  notificationText: string;
  /** Its message ("214 files are up to date"), shown under the event. */
  notificationDescription?: string;
  notificationTime: string | number;
  timestamp?: number;
  buttonText?: string;
  buttonLink?: string;
  unread?: boolean;
  selected?: boolean;
  onClick?: () => void;
  onReadStatusChange?: (id: number, isUnread: boolean) => void;
  onClose?: () => void;
}

const NotificationMenuItem: React.FC<NotificationItemProps> = ({
  id,
  notificationType,
  notificationSubType,
  notificationText,
  notificationDescription,
  notificationTime,
  timestamp,
  buttonText,
  buttonLink,
  unread = false,
  onClick,
  onReadStatusChange,
}) => {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [currentVersion, setCurrentVersion] = useState<string>("");
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);
  const { refresh } = useNotifications();

  useEffect(() => {
    getVersion()
      .then(setCurrentVersion)
      .catch((err: unknown) =>
        console.warn("[NotificationMenuItem] Failed to get app version:", err)
      );
  }, []);

  const isUpdateNotification =
    notificationType === "Hippius" &&
    notificationSubType &&
    notificationSubType.match(/^\d+\.\d+/);
  const isUpdateAlreadyInstalled =
    isUpdateNotification &&
    currentVersion &&
    isVersionGreaterOrEqual(currentVersion, notificationSubType);
  const shouldShowButton = buttonText && buttonLink && !isUpdateAlreadyInstalled;

  const handleReadStatusToggle = () => {
    if (id && onReadStatusChange) {
      onReadStatusChange(id, !unread);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const handleArchive = async () => {
    if (!id) return;
    try {
      setIsArchiving(true);
      await new Promise((r) => setTimeout(r, 160));
      await deleteNotification(id);
      await refresh();
      await refreshUnread();
    } catch (error) {
      console.error("Failed to delete notification:", error);
    }
  };

  const typeColor = WARNING_TYPES.has(notificationType) ? "bg-drive-danger" : "bg-drive-accent";
  const hasTime = Boolean(timestamp || notificationTime);
  const showRightColumn = unread || !!shouldShowButton || hasTime;

  return (
    <>
      <div
        className={cn(
          "relative flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-3 transition-colors",
          "hover:bg-drive-row-active",
          unread && "bg-drive-row-unread",
          isArchiving && "opacity-0 scale-[0.98] transition-all duration-150"
        )}
        onClick={onClick}
        onContextMenu={handleContextMenu}
      >
        {/* Left colored indicator line */}
        <div
          className={cn(
            "w-[2px] self-stretch rounded-full flex-shrink-0 mt-[2px]",
            unread ? typeColor : "bg-drive-border-strong"
          )}
        />

        {/* Content */}
        <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
          <p className="line-clamp-2 text-body-03 leading-[18px] text-drive-text [overflow-wrap:anywhere]">
            {unread ? <span className="sr-only">New: </span> : null}
            <bdi>{notificationText}</bdi>
          </p>
          {notificationDescription ? (
            <p className="line-clamp-2 text-[13px] leading-[17px] tracking-[-0.26px] text-drive-text-muted">
              {notificationDescription}
            </p>
          ) : null}
        </div>

        {/* Right: time + badge dot (top) + view button (bottom) */}
        {showRightColumn && (
          <div className="flex flex-col items-end justify-between self-stretch flex-shrink-0 gap-2">
            <div className="flex items-center gap-[6px]">
              {/* Relative time — same `react-timeago` source as the
               *  notifications page list, so the two surfaces never drift.
               *  `timestamp` is the canonical ms-epoch from the DB;
               *  `notificationTime` is the stored pre-formatted fallback
               *  for legacy rows without one. Sits directly left of the
               *  unread dot, mirroring the page layout. */}
              {hasTime && (
                <span className="text-[11px] font-medium leading-[16px] tracking-[-0.22px] text-drive-text-subtle whitespace-nowrap">
                  {timestamp ? <TimeAgo date={timestamp} /> : notificationTime}
                </span>
              )}
              {unread && (
                <div aria-hidden className={cn("size-2 flex-shrink-0 rounded-full", typeColor)} />
              )}
            </div>
            {shouldShowButton ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onClick?.();
                }}
                className="whitespace-nowrap rounded-full border border-drive-border bg-drive-raised px-2 py-1 text-[10px] leading-[11px] tracking-[-0.2px] text-drive-text shadow-raised-bevel transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
              >
                <span className="flex items-center gap-[3px]">
                  View
                  <Icons.ArrowRightFill className="size-[9px]" />
                </span>
              </button>
            ) : null}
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
          onArchiveStart={() => {
            setIsArchiving(true);
            handleArchive();
          }}
        />
      )}
    </>
  );
};

export default NotificationMenuItem;
