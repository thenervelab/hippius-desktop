import React from "react";
import { cn } from "@/lib/utils";

interface NoNotificationsFoundProps {
  heightClassName?: string;
  title?: string;
}

const NoNotificationsFound: React.FC<NoNotificationsFoundProps> = ({
  heightClassName = "h-full min-h-[16rem]",
  title = "No notifications yet",
}) => {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center text-center w-full px-6",
        heightClassName
      )}
    >
      <div className="mb-4">
        <img
          src="/assets/notifications/notification-center.png"
          alt=""
          className="size-[96px] object-contain dark:hidden"
        />
        <img
          src="/assets/notifications/notification-center-dark.png"
          alt=""
          className="size-[96px] object-contain hidden dark:block"
        />
      </div>
      <h3 className="text-body-02 text-drive-text">{title}</h3>
    </div>
  );
};

export default NoNotificationsFound;
