"use client";

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import * as Menubar from "@radix-ui/react-menubar";
import NotificationMenuHeader from "./NotificationMenuHeader";
import NotificationMenuList from "./NotificationMenuList";
import { useNotifications } from "@/lib/hooks/useNotifications";
import { useSetAtom, useAtom } from "jotai";
import {
  enabledNotificationTypesAtom,
  refreshEnabledTypesAtom,
  refreshUnreadCountAtom,
} from "@/components/page-sections/notifications/notificationStore";
import NoNotificationsFound from "@/components/page-sections/notifications/NoNotificationsFound";
import NoNotificationsEnabled from "@/components/page-sections/notifications/NoNotificationsEnabled";
import NotificationsLoadError from "@/components/page-sections/notifications/NotificationsLoadError";
import NotificationMenuFooter from "./NotificationMenuFooter";
import { notificationCategoryLabel } from "@/app/lib/helpers/notificationCategories";
import { revealHeldDelete } from "@/app/lib/massDelete/notificationLink";
import { revealEmptyRemote } from "@/app/lib/emptyRemote/notificationLink";
import GoldenHippoBellItem from "@/components/golden-hippo/GoldenHippoBellItem";
import { useGoldenHippo } from "@/components/golden-hippo/GoldenHippoProvider";

interface Props {
  count: number;
  onClose?: () => void;
  /** Hands the delete-all flow to the menu root, which owns the
   *  confirmation dialog (it must outlive this dropdown content). */
  onRequestClearAll?: () => void;
}

const NotificationMenuContent: React.FC<Props> = ({
  count,
  onClose,
  onRequestClearAll,
}) => {
  const [enabledTypes] = useAtom(enabledNotificationTypesAtom);
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);
  const [activeCategory, setActiveCategory] = useState("All");
  const router = useRouter();

  const { notifications, loadFailed, refresh, markRead, markUnread, markAllRead } =
    useNotifications();
  const gift = useGoldenHippo();
  // The gift item is not one of the stored categories: it shows under "All".
  const giftShown = !!gift?.bellItem && activeCategory === "All";

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    refreshEnabledTypes();
  }, [refreshEnabledTypes]);

  // Reset to "All" if the active category gets disabled
  useEffect(() => {
    if (activeCategory !== "All" && !enabledTypes.includes(activeCategory)) {
      setActiveCategory("All");
    }
  }, [enabledTypes, activeCategory]);

  const categoryOptions = useMemo(() => [
    { value: "All", label: "All" },
    ...enabledTypes.map((type) => ({
      value: type,
      label: notificationCategoryLabel(type),
    })),
  ], [enabledTypes]);

  const filteredNotifications = useMemo(
    () =>
      activeCategory === "All"
        ? notifications
        : notifications.filter((n) => n.type === activeCategory),
    [notifications, activeCategory],
  );

  const handleSelect = async (id: number) => {
    // A held-delete or empty-drive row also brings back the banner the
    // user put away ("Decide later", "Keep my files").
    const buttonLink = notifications.find((n) => n.id === id)?.buttonLink;
    if (!revealHeldDelete(buttonLink)) revealEmptyRemote(buttonLink);
    onClose?.();
    router.push(`/notifications?selected=${id}`);
  };

  const handleReadToggle = async (id: number, unread: boolean) => {
    try {
      await (unread ? markUnread(id) : markRead(id));
    } catch (error) {
      console.error("Failed to change a notification:", error);
      toast.error(unread ? "Couldn't mark it as unread" : "Couldn't mark it as read");
    }
  };

  const handleOpenSettings = () => {
    onClose?.();
    router.push("/settings?section=notifications");
  };

  // Mirrors the notifications page's "Mark all as read": the atom updates
  // the shared list in place, so the menu stays open and rows settle.
  const handleMarkAllRead = async () => {
    try {
      gift?.readBellItem();
      await markAllRead();
      toast.success("All notifications marked as read");
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error);
      toast.error("Couldn't mark your notifications as read");
    }
    void refreshUnread();
  };

  return (
    <>
      <NotificationMenuHeader
        count={count}
        onClose={onClose}
        activeCategory={activeCategory}
        onCategoryChange={setActiveCategory}
        categoryOptions={categoryOptions}
        onMarkAllRead={handleMarkAllRead}
        onClearAll={onRequestClearAll}
        bulkActionsDisabled={notifications.length === 0}
      />

      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* A read that failed over a list kept from before: one line. */}
        {loadFailed && filteredNotifications.length > 0 ? (
          <NotificationsLoadError inline onRetry={refresh} />
        ) : null}
        {giftShown ? (
          <div className="px-[4px] pt-[4px]">
            <Menubar.Item asChild>
              <GoldenHippoBellItem onSelect={onClose} />
            </Menubar.Item>
          </div>
        ) : null}
        {enabledTypes.length === 0 && !loadFailed ? (
          <div className="p-4">
            <NoNotificationsEnabled
              heightClassName="min-h-[15rem]"
              onOpenSettings={handleOpenSettings}
            />
          </div>
        ) : filteredNotifications.length === 0 && loadFailed ? (
          <NotificationsLoadError heightClassName="min-h-[15rem]" onRetry={refresh} />
        ) : filteredNotifications.length === 0 ? (
          giftShown ? null : <NoNotificationsFound heightClassName="min-h-[15rem]" />
        ) : (
          <NotificationMenuList
            notifications={filteredNotifications}
            onSelectNotification={handleSelect}
            onReadStatusChange={handleReadToggle}
          />
        )}
      </div>

      {filteredNotifications.length > 0 && (
        <NotificationMenuFooter onClose={onClose} />
      )}
    </>
  );
};

export default NotificationMenuContent;
