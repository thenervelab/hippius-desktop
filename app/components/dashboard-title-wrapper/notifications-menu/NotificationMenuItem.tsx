"use client";

import React, { useState } from "react";
import * as Menubar from "@radix-ui/react-menubar";
import TimeAgo from "react-timeago";
import { cn } from "@/app/lib/utils";
import NotificationContextMenu from "@/components/page-sections/notifications/NotificationContextMenu";
import { useDeleteNotification } from "@/components/page-sections/notifications/useDeleteNotification";
import { IconComponent } from "@/app/lib/types";

/** The icon and dot of an unread notification: red for money, blue for the rest. */
const WARNING_TYPES = new Set(["Subscription", "Balance", "Credits"]);

interface NotificationItemProps {
  id?: number;
  icon: IconComponent;
  notificationType: string;
  /** The event ("Sync finished"). */
  notificationText: string;
  /** Its message ("214 files are up to date"), shown under the event. */
  notificationDescription?: string;
  notificationTime: string | number;
  timestamp?: number;
  unread?: boolean;
  onClick?: () => void;
  onReadStatusChange?: (id: number, isUnread: boolean) => void;
}

const NotificationMenuItem: React.FC<NotificationItemProps> = ({
  id,
  icon: Icon,
  notificationType,
  notificationText,
  notificationDescription,
  notificationTime,
  timestamp,
  unread = false,
  onClick,
  onReadStatusChange,
}) => {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const { deleting, remove } = useDeleteNotification(id);

  const handleReadStatusToggle = () => {
    if (id && onReadStatusChange) {
      onReadStatusChange(id, !unread);
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const warning = WARNING_TYPES.has(notificationType);

  return (
    <>
      {/* A menu item, so the arrow keys move between rows, Enter opens one
          and its words (title, line, time) are read out together. */}
      <Menubar.Item
        onSelect={onClick}
        className={cn(
          "relative flex cursor-pointer items-start gap-2 rounded-lg px-2 py-2.5 outline-none transition-colors",
          "hover:bg-drive-row-active data-[highlighted]:bg-drive-row-active",
          "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drive-accent/40",
          unread && "bg-drive-row-unread",
          deleting && "opacity-0 scale-[0.98] transition-all duration-150"
        )}
        onContextMenu={handleContextMenu}
      >
        <Icon
          aria-hidden
          className={cn(
            "mt-px size-[18px] shrink-0",
            !unread ? "text-drive-text-subtle" : warning ? "text-drive-danger" : "text-drive-accent-link",
          )}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="line-clamp-2 text-left text-body-03 text-drive-text [overflow-wrap:anywhere]">
            {unread ? <span className="sr-only">New: </span> : null}
            <bdi>{notificationText}</bdi>
          </span>
          {notificationDescription ? (
            <p className="line-clamp-2 text-body-04 text-drive-text-muted">{notificationDescription}</p>
          ) : null}
        </div>

        {/* `timestamp` is the canonical time; `notificationTime` is the text
            stored with a row that has none. */}
        <div className="flex h-5 shrink-0 items-center gap-1.5">
          {timestamp || notificationTime ? (
            <span className="whitespace-nowrap text-body-04 text-drive-text-subtle">
              {timestamp ? <TimeAgo date={timestamp} /> : notificationTime}
            </span>
          ) : null}
          {/* Always as wide, so the times line up whether or not a row is read. */}
          <span
            aria-hidden
            className={cn("size-2 rounded-full", unread && (warning ? "bg-drive-danger" : "bg-drive-accent"))}
          />
        </div>
      </Menubar.Item>

      {contextMenu && (
        <NotificationContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          isUnread={unread}
          onClose={() => setContextMenu(null)}
          onToggleReadStatus={handleReadStatusToggle}
          onDelete={id === undefined ? undefined : () => void remove()}
        />
      )}
    </>
  );
};

export default NotificationMenuItem;
