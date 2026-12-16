import React from "react";
import { cn } from "@/lib/utils";

interface NoNotificationsFoundProps {
  heightClassName?: string;
}

const NoNotificationsFound: React.FC<NoNotificationsFoundProps> = ({
  heightClassName = "h-full min-h-[16rem]",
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
          alt="No notifications"
          className="size-[96px] object-contain dark:hidden"
        />
        <img
          src="/assets/notifications/notification-center-dark.png"
          alt="No notifications"
          className="size-[96px] object-contain hidden dark:block"
        />
      </div>
      <h3 className="text-body-02 text-drive-text">Nothing here</h3>
      <p className="mt-2 max-w-[15rem] text-body-03 text-drive-text-subtle">
        This is the notifications center. Any update will be present here.
      </p>
    </div>
  );
};

export default NoNotificationsFound;
