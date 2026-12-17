"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { WifiOff } from "lucide-react";
import Banner from "@/components/ui/Banner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import useIsOnline from "@/lib/hooks/useIsOnline";

/**
 * "You're offline" banner.
 *
 * Mounted inside the page content area (the `<main>` in `ResponsiveContent`),
 * NOT in the top bar / sidebar — so reconnecting only refreshes the current
 * page's data and the app shell never reloads.
 *
 * Why a banner instead of per-table error states: every read in the desktop
 * app goes through local Tauri IPC that resolves OK even when offline (returns
 * empty / cached / local-disk data), so individual queries never error on
 * their own. `useIsOnline` (navigator.onLine) is the single source of truth
 * for "no connection", and this banner is the one explicit signal.
 *
 * "Reconnect" refetches every *active* (mounted) query — that's the current
 * page's data — without remounting anything. When the OS reports the
 * connection is back, the same refresh runs automatically and the banner hides.
 */
export default function OfflineBanner({ className }: { className?: string }) {
  const isOnline = useIsOnline();
  const queryClient = useQueryClient();
  const [isReconnecting, setIsReconnecting] = useState(false);

  const refreshActiveData = useCallback(async () => {
    setIsReconnecting(true);
    try {
      // `type: "active"` = only queries with a live observer, i.e. the data
      // the currently-mounted page is showing. The top bar / sidebar keep
      // their components; their queries just refetch in place.
      await queryClient.refetchQueries({ type: "active" });
    } finally {
      setIsReconnecting(false);
    }
  }, [queryClient]);

  // Auto-refresh the page's data the moment the OS reports we're back online,
  // so the user doesn't have to click anything after their connection returns.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!isOnline) {
      wasOffline.current = true;
      return;
    }
    if (wasOffline.current) {
      wasOffline.current = false;
      void refreshActiveData();
    }
  }, [isOnline, refreshActiveData]);

  if (isOnline) return null;

  return (
    <Banner
      tone="warning"
      icon={WifiOff}
      title="You're offline"
      className={cn("mt-2", className)}
      role="status"
      aria-live="polite"
      actions={
        <Button variant="plain" size="xs" onClick={refreshActiveData} loading={isReconnecting}>
          {isReconnecting ? "Reconnecting..." : "Reconnect"}
        </Button>
      }
    >
      Changes sync when the connection is back.
    </Banner>
  );
}
