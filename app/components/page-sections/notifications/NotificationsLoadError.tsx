import React, { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const NOTIFICATIONS_LOAD_FAILED = "Couldn't load notifications.";
export const NOTIFICATIONS_REFRESH_FAILED = "Couldn't refresh notifications.";

/**
 * Said when the notifications could not be read, in place of "No
 * notifications yet" (a failed read is not an empty inbox). With nothing
 * shown yet it fills the list's room; over a list kept from before it is one
 * line above it.
 */
export default function NotificationsLoadError({
  onRetry,
  inline = false,
  heightClassName = "h-full min-h-[16rem]",
}: {
  onRetry: () => Promise<unknown> | void;
  /** One line over a list that is still shown. */
  inline?: boolean;
  heightClassName?: string;
}) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  if (inline) {
    return (
      <div role="alert" className="flex items-center gap-2 px-4 py-1.5 text-body-04 text-drive-text-muted">
        <span className="min-w-0 flex-1">{NOTIFICATIONS_REFRESH_FAILED}</span>
        <Button variant="plain" size="mini" onClick={() => void retry()} disabled={retrying}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className={cn("flex w-full flex-col items-center justify-center gap-3 px-6 text-center", heightClassName)}
    >
      <p className="text-body-02 text-drive-text">{NOTIFICATIONS_LOAD_FAILED}</p>
      <Button variant="secondary" size="xs" onClick={() => void retry()} loading={retrying}>
        Try again
      </Button>
    </div>
  );
}
