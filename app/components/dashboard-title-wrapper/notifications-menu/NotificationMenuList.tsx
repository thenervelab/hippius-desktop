import React from "react";
import NotificationMenuItem from "./NotificationMenuItem";
import { UiNotification } from "@/components/page-sections/notifications/types";

interface NotificationListProps {
  notifications: UiNotification[];
  selectedNotificationId?: number | null;
  onSelectNotification: (id: number) => void;
  onReadStatusChange?: (id: number, isUnread: boolean) => void;
  onClose?: () => void;
}

const NotificationMenuList: React.FC<NotificationListProps> = ({
  notifications,
  selectedNotificationId,
  onSelectNotification,
  onReadStatusChange,
  onClose,
}) => {
  return (
    <div className="flex w-full flex-col gap-1 p-1">
      {notifications.map((notification) => (
        <NotificationMenuItem
          key={notification.id}
          id={notification.id}
          onClose={onClose}
          icon={notification.icon}
          notificationType={notification.type}
          notificationSubType={notification.subType}
          notificationText={notification.title}
          notificationDescription={notification.description}
          notificationTime={notification.time}
          timestamp={notification.timestamp}
          buttonText={notification.buttonText}
          buttonLink={notification.buttonLink}
          unread={notification.unread}
          selected={notification.id === selectedNotificationId}
          onClick={() => onSelectNotification(notification.id)}
          onReadStatusChange={onReadStatusChange}
        />
      ))}
    </div>
  );
};

export default NotificationMenuList;
