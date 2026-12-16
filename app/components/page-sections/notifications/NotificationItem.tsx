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

/** An unread notification about money is marked red, the rest blue. */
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
  icon: Icon,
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

  const warning = WARNING_TYPES.has(notificationType);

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
          "group relative flex cursor-pointer items-start gap-2 rounded-lg px-1.5 py-2 transition-colors",
          selected
            ? "bg-drive-accent/10"
            : unread
              ? "bg-drive-row-unread hover:bg-drive-row-active"
              : "hover:bg-drive-row-active",
          isArchiving && "scale-[0.98] opacity-0 transition-all duration-150",
        )}
        onClick={onClick}
        onContextMenu={handleContextMenu}
      >
        <Icon
          aria-hidden
          className={cn(
            "mt-px size-[18px] shrink-0",
            !unread ? "text-drive-text-subtle" : warning ? "text-drive-danger" : "text-drive-accent-link",
          )}
        />

        <div className="min-w-0 flex-1">
          {/* The name is the keyboard's way in; its click reaches the row's. */}
          <button
            type="button"
            aria-current={selected || undefined}
            title={notificationText}
            className="block max-w-full truncate rounded text-left text-body-03 text-drive-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
          >
            {unread && <span className="sr-only">Unread: </span>}
            {notificationText}
          </button>
          <p className="truncate text-body-04 text-drive-text-muted">{notificationCategoryLabel(notificationType)}</p>
        </div>

        {/* `timestamp` is the canonical time; `notificationTime` is the text
            stored with a row that has none. */}
        {(timestamp || notificationTime) && (
          <span className="shrink-0 whitespace-nowrap text-body-04 text-drive-text-subtle">
            {timestamp ? <TimeAgo date={timestamp} /> : notificationTime}
          </span>
        )}

        {/* One place for both: the unread dot, and Delete while the row is under the pointer. */}
        <div className="relative -mt-0.5 flex size-6 shrink-0 items-center justify-center">
          {unread && (
            <span
              aria-hidden
              className={cn(
                "absolute size-2 rounded-full transition-opacity duration-150 group-focus-within:opacity-0 group-hover:opacity-0",
                warning ? "bg-drive-danger" : "bg-drive-accent",
              )}
            />
          )}
          <button
            type="button"
            className="absolute inset-0 flex items-center justify-center rounded-md text-drive-text-subtle opacity-0 transition-opacity duration-150 hover:text-drive-danger focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 group-focus-within:opacity-100 group-hover:opacity-100"
            onClick={handleDelete}
            aria-label={`Delete ${notificationText}`}
            title="Delete notification"
          >
            <Trash2 className="size-4" />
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
