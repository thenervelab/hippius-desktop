import React from "react";
import NotificationMenuItem from "./NotificationMenuItem";
import { UiNotification } from "@/components/page-sections/notifications/types";

interface NotificationListProps {
  notifications: UiNotification[];
  onSelectNotification: (id: number) => void;
  onReadStatusChange?: (id: number, isUnread: boolean) => void;
}

const NotificationMenuList: React.FC<NotificationListProps> = ({
  notifications,
  onSelectNotification,
  onReadStatusChange,
}) => {
  return (
    <div className="flex w-full flex-col gap-1 p-1">
      {notifications.map((notification) => (
        <NotificationMenuItem
          key={notification.id}
          id={notification.id}
          icon={notification.icon}
          notificationType={notification.type}
          notificationText={notification.title}
          notificationDescription={notification.description}
          notificationTime={notification.time}
          timestamp={notification.timestamp}
          unread={notification.unread}
          onClick={() => onSelectNotification(notification.id)}
          onReadStatusChange={onReadStatusChange}
        />
      ))}
    </div>
  );
};

export default NotificationMenuList;
