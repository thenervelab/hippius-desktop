import React from "react";
import { Settings } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface NoNotificationsEnabledProps {
  heightClassName?: string;
  onOpenSettings: () => void;
}

const NoNotificationsEnabled: React.FC<NoNotificationsEnabledProps> = ({
  heightClassName = "h-full min-h-[16rem]",
  onOpenSettings,
}) => {
  return (
    <div className={cn("flex w-full flex-col items-center justify-center p-6 text-center", heightClassName)}>
      <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-drive-accent/10 text-drive-accent-link">
        <Settings className="size-5" aria-hidden />
      </span>
      <h3 className="text-body-02 text-drive-text">Notifications Disabled</h3>
      <p className="mb-4 mt-1 max-w-sm text-body-03 text-drive-text-subtle">
        You have not enabled any notification preferences. Enable notifications to stay updated.
      </p>
      <Button variant="secondary" size="sm" className="h-8 gap-1.5 px-3 text-sm" onClick={onOpenSettings}>
        <Settings className="size-4" aria-hidden />
        Notification Settings
      </Button>
    </div>
  );
};

export default NoNotificationsEnabled;
