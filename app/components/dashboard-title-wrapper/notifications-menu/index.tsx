"use client";

import { useCreditsNotification } from "@/app/lib/hooks/useCreditsNotification";
import { useFilesNotification } from "@/app/lib/hooks/useFilesNotification";
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useAtom, useSetAtom } from "jotai";
import * as Menubar from "@radix-ui/react-menubar";
import { toast } from "sonner";

import {
  unreadCountAtom,
  refreshUnreadCountAtom,
} from "@/components/page-sections/notifications/notificationStore";
import { usePathname } from "next/navigation";

import NotificationIconButton, { TOP_BAR_ICON_BUTTON_CURRENT_CLASS } from "./NotificationIconButton";
import { isOnRoute } from "@/components/top-bar/isOnRoute";
import cn from "@/app/lib/utils/cn";
import NotificationMenuContent from "./NotificationMenuContent";
import { useNotificationPreferences } from "@/app/lib/hooks/useNotificationPreferences";
import { useNotifications } from "@/lib/hooks/useNotifications";
import { deleteAllNotifications } from "@/app/lib/helpers/notificationsDb";
import ArchiveAllConfirmationDialog from "@/components/page-sections/notifications/ArchiveAllConfirmationDialog";
import { useGoldenHippo } from "@/components/golden-hippo/GoldenHippoProvider";

type Props = {
  className?: string;
};

export default function NotificationMenu({ className = "delay-500" }: Props) {
  // Held as pressed while the Notifications page is open.
  const onNotificationsPage = isOnRoute(usePathname(), "/notifications");
  useCreditsNotification();
  useNotificationPreferences();
  useFilesNotification();
  // useNotifications refreshes notifications on mount (Rust scopes the read to
  // the session account), ensuring the unread count is available immediately.
  const { refresh } = useNotifications();
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);
  const [storedUnread] = useAtom(unreadCountAtom);
  // The gift's "This week's gift is ready" counts as unread too, per round,
  // until it is clicked or the gift is opened (`golden-hippo/bell.ts`).
  const giftUnread = useGoldenHippo()?.bellItem?.unread ? 1 : 0;
  const count = storedUnread + giftUnread;
  const [menuValue, setMenuValue] = useState<string>("");
  // Delete-all confirmation. Owned here — NOT inside the dropdown content —
  // because opening a modal steals focus and closes the menu, which would
  // unmount a dialog rendered within it.
  const [isClearDialogOpen, setIsClearDialogOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  // Open this dropdown when the tray popover's bell is clicked. The popover is
  // a separate webview, so it focuses this window and emits the event rather
  // than rendering the notifications portal itself (which would duplicate the
  // notification-generator hooks above). See `app/tray-panel/page.tsx`.
  useEffect(() => {
    const unlisten = listen("hippius:tray-open-notifications", () => {
      setMenuValue("notifications");
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  // Same flow as the notifications page's "Clear all" — confirm, delete all
  // rows for the session account in Rust, then refresh the shared list and
  // the unread badge.
  const handleClearAllConfirm = async () => {
    setIsClearing(true);
    try {
      await deleteAllNotifications();
      await refresh();
      await refreshUnread();
      toast.success("All notifications deleted");
    } catch (error) {
      console.error("Failed to delete all notifications:", error);
      toast.error("Failed to delete notifications");
    } finally {
      setIsClearing(false);
      setIsClearDialogOpen(false);
    }
  };

  return (
    <>
      <Menubar.Root
        className="h-full flex items-center"
        value={menuValue}
        onValueChange={setMenuValue}
      >
        <Menubar.Menu value="notifications">
          <Menubar.Trigger asChild>
            <NotificationIconButton
              className={cn(className, onNotificationsPage && TOP_BAR_ICON_BUTTON_CURRENT_CLASS)}
              data-current={onNotificationsPage ? "" : undefined}
              count={count}
            />
          </Menubar.Trigger>

          <Menubar.Portal>
            <Menubar.Content
              align="end"
              sideOffset={8}
              className="z-50 flex max-h-[calc(100vh-5rem)] w-[26.75rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-surface shadow-popover-strong"
            >
              <NotificationMenuContent
                count={count}
                onClose={() => setMenuValue("")} // Close by clearing value
                onRequestClearAll={() => {
                  setMenuValue("");
                  setIsClearDialogOpen(true);
                }}
              />
            </Menubar.Content>
          </Menubar.Portal>
        </Menubar.Menu>
      </Menubar.Root>

      <ArchiveAllConfirmationDialog
        open={isClearDialogOpen}
        onClose={() => setIsClearDialogOpen(false)}
        onConfirm={handleClearAllConfirm}
        loading={isClearing}
      />
    </>
  );
}
