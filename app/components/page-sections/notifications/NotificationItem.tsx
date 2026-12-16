"use client";

import React, { useState } from "react";
import TimeAgo from "react-timeago";
import { IconComponent } from "@/app/lib/types";
import { cn } from "@/app/lib/utils";
import NotificationContextMenu from "./NotificationContextMenu";
import { useSetAtom } from "jotai";
import { deleteNotification } from "@/app/lib/helpers/notificationsDb";
import { notificationCategoryLabel } from "@/app/lib/helpers/notificationCategories";
import { refreshUnreadCountAtom } from "@/components/page-sections/notifications/notificationStore";
import { Trash2 } from "lucide-react";

/** The line beside an unread notification: red for money, blue for the rest. */
const WARNING_TYPES = new Set(["Subscription", "Balance", "Credits"]);

interface NotificationItemProps {
  id?: number;
  icon: IconComponent;
  notificationType: string;
  notificationSubType?: string;
  notificationText: string;
  notificationDescription?: string;
  notificationTime: string | number;
  timestamp?: number;
  buttonText?: string;
  buttonLink?: string;
  unread?: boolean;
  selected?: boolean;
  onClick?: () => void;
  onReadStatusChange?: (id: number, isUnread: boolean) => void;
  onRefresh?: () => void;
}

const NotificationItem: React.FC<NotificationItemProps> = ({
  id,
  notificationType,
  notificationText,
  notificationTime,
  timestamp,
  unread = false,
  selected = false,
  onClick,
  onReadStatusChange,
  onRefresh,
}) => {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);

  const accentClass = !unread
    ? "bg-drive-border-strong"
    : WARNING_TYPES.has(notificationType)
      ? "bg-drive-danger"
      : "bg-drive-accent";

  const handleReadStatusToggle = () => {
    if (id && onReadStatusChange) {
      onReadStatusChange(id, !unread);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const handleDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!id) return;
    try {
      setIsArchiving(true);
      await new Promise((r) => setTimeout(r, 160));
      await deleteNotification(id);
      await refreshUnread();
      if (onRefresh) onRefresh();
    } catch (error) {
      console.error("Failed to delete notification:", error);
    }
  };

  return (
    <>
      <div
        className={cn(
          "flex items-start gap-2.5 px-2.5 py-3 rounded-lg cursor-pointer transition-colors group relative",
          selected
            ? "bg-drive-accent/10 ring-1 ring-drive-accent/40"
            : unread
            ? "bg-drive-row-unread hover:bg-drive-row-active"
            : "hover:bg-drive-row-active",
          isArchiving && "opacity-0 scale-[0.98] transition-all duration-150"
        )}
        onClick={onClick}
        onContextMenu={handleContextMenu}
      >
        {/* Accent line */}
        <div className={cn("w-0.5 self-stretch rounded-full flex-shrink-0 min-h-[1.125rem]", accentClass)} />

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <p className="flex-1 min-w-0 text-body-03 truncate text-drive-text">
              {notificationCategoryLabel(notificationType)}
            </p>
            {/* Relative time pill — same `react-timeago` formatter the
             *  detail view uses, so the list and detail surfaces never
             *  drift. `timestamp` is the canonical signal (ms-precise
             *  epoch ms from the DB); `notificationTime` is a stored
             *  pre-formatted string used as a fallback when the row
             *  has no numeric timestamp (legacy rows). */}
            {(timestamp || notificationTime) && (
              <span className="shrink-0 text-[11px] font-medium leading-[16px] tracking-[-0.22px] text-drive-text-subtle whitespace-nowrap">
                {timestamp ? <TimeAgo date={timestamp} /> : notificationTime}
              </span>
            )}
          </div>
          <p className="text-[13px] font-medium leading-[16.9px] truncate mt-0.5 text-drive-text-subtle">
            {notificationText}
          </p>
        </div>

        {/* Shared slot: unread dot fades out on hover, trash fades in */}
        <div className="relative flex-shrink-0 flex items-center justify-center size-4 self-start mt-1">
          {unread && (
            <div className="absolute size-2 rounded-full bg-drive-accent transition-opacity duration-150 group-hover:opacity-0" />
          )}
          <button
            className="absolute rounded opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent transition-opacity duration-150 text-drive-text-subtle hover:text-drive-danger"
            onClick={handleDelete}
            aria-label="Delete notification"
            title="Delete notification"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      {contextMenu && (
        <NotificationContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          isUnread={unread}
          onClose={() => setContextMenu(null)}
          onToggleReadStatus={handleReadStatusToggle}
          notificationId={id}
          onArchived={() => {
            setContextMenu(null);
            if (onRefresh) onRefresh();
          }}
          onArchiveStart={() => setIsArchiving(true)}
        />
      )}
    </>
  );
};

export default NotificationItem;
