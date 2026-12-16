"use client";

import React, { useEffect, useState, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import IconButton from "@/components/ui/IconButton";
import SegmentedControl from "@/components/ui/SegmentedControl";
import UnderlineTabs from "@/components/ui/tabs/UnderlineTabs";
import { Bell, Settings } from "lucide-react";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import NotificationList from "./NotificationList";
import NotificationDetailView from "./NotificationDetailView";
import NoNotificationsFound from "./NoNotificationsFound";
import NoNotificationsEnabled from "./NoNotificationsEnabled";
import { toast } from "sonner";
import { useSetAtom, useAtom } from "jotai";
import {
  refreshUnreadCountAtom,
  enabledNotificationTypesAtom,
  refreshEnabledTypesAtom,
} from "@/components/page-sections/notifications/notificationStore";
import type { IconComponent } from "@/app/lib/types";
import { UiNotification } from "./types";
import { useNotifications } from "@/lib/hooks/useNotifications";
import { useRouter, useSearchParams } from "next/navigation";
import { iconMap } from "@/app/lib/helpers/notificationIcons";
import { notificationCategoryLabel } from "@/app/lib/helpers/notificationCategories";
import { deleteAllNotifications } from "@/app/lib/helpers/notificationsDb";
import { revealHeldDelete } from "@/app/lib/massDelete/notificationLink";
import { revealEmptyRemote } from "@/app/lib/emptyRemote/notificationLink";
import ArchiveAllConfirmationDialog from "./ArchiveAllConfirmationDialog";

const READ_FILTER_OPTIONS = [
  { label: "All", value: "all" },
  { label: "Unread", value: "unread" },
] as const;

const Notifications = () => {
  const [activeTab, setActiveTab] = useState("All");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [isArchiveDialogOpen, setIsArchiveDialogOpen] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const router = useRouter();
  const openSettings = () => router.push("/settings?section=notifications");
  const [enabledTypes] = useAtom(enabledNotificationTypesAtom);
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);

  const searchParams = useSearchParams();
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);

  const { notifications, refresh, markRead, markUnread, markAllRead } =
    useNotifications();

  const tabs = useMemo(
    () => [
      ...(enabledTypes.length > 0 ? [{ tabName: "All", displayName: "All" }] : []),
      ...enabledTypes.map((type) => ({
        tabName: type,
        displayName: notificationCategoryLabel(type),
      })),
    ],
    [enabledTypes]
  );

  useEffect(() => {
    refresh();
    refreshEnabledTypes();
  }, [refresh, refreshEnabledTypes]);

  useEffect(() => {
    if (
      (activeTab === "All" && enabledTypes.length === 0) ||
      (activeTab !== "All" && !enabledTypes.includes(activeTab))
    ) {
      setActiveTab(tabs[0]?.tabName || "");
    }
  }, [enabledTypes, activeTab, tabs]);

  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((tab) => tab.tabName === activeTab)) {
      setActiveTab(tabs[0].tabName);
    }
  }, [tabs, activeTab]);

  // Opening one reads it. If that could not be saved it only stays unread.
  const readOnOpening = useCallback(
    (id: number) =>
      markRead(id)
        .catch((error) => console.warn("Failed to mark a notification as read:", error))
        .then(() => refreshUnread()),
    [markRead, refreshUnread],
  );

  useEffect(() => {
    const raw = searchParams.get("selected");
    if (!raw) return;
    const id = Number(raw);
    if (Number.isNaN(id)) return;
    setSelectedId(id);
    void readOnOpening(id);
    const params = new URLSearchParams(searchParams.toString());
    params.delete("selected");
    window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}`);
  }, [searchParams, readOnOpening]);

  const items: UiNotification[] = notifications.map((n) => ({
    ...n,
    icon: iconMap[n.type] ?? (Bell as IconComponent),
  }));

  const visible = items
    .filter((n) => activeTab === "All" || n.type === activeTab)
    .filter((n) => !onlyUnread || n.unread);

  const onReadToggle = async (id: number, unread: boolean) => {
    try {
      await (unread ? markUnread(id) : markRead(id));
      toast.success(unread ? "Marked as unread" : "Marked as read");
    } catch (error) {
      console.error("Failed to change a notification:", error);
      toast.error(unread ? "Couldn't mark it as unread" : "Couldn't mark it as read");
    }
    void refreshUnread();
  };

  const onItemClick = (id: number) => {
    // A held-delete or empty-drive row also brings back the banner the
    // user put away ("Decide later", "Keep my files").
    const buttonLink = items.find((n) => n.id === id)?.buttonLink;
    if (!revealHeldDelete(buttonLink)) revealEmptyRemote(buttonLink);
    void readOnOpening(id);
    setSelectedId(id);
  };

  // Looked up in the whole list: opening an unread one under the Unread filter
  // turns it read, and it must stay open rather than vanish from the list.
  const selected = selectedId ? (items.find((n) => n.id === selectedId) ?? null) : null;

  const detail = selected
    ? {
        id: selected.id,
        icon: selected.icon,
        type: selected.type,
        subType: selected.subType,
        title: selected.title ?? "",
        description: selected.description ?? "",
        releaseNotes: selected.releaseNotes ?? "",
        time: selected.time,
        timestamp: selected.timestamp,
        actionText: selected.buttonText,
        actionLink: selected.buttonLink,
        unread: selected.unread,
      }
    : null;

  const handleAllRead = async () => {
    try {
      await markAllRead();
      toast.success("All notifications marked as read");
    } catch (error) {
      console.error("Failed to mark all notifications as read:", error);
      toast.error("Couldn't mark your notifications as read");
    }
    void refreshUnread();
  };

  const handleArchiveAllConfirm = async () => {
    // Deletion is scoped to the session account in Rust; no frontend address gate.
    setIsArchiving(true);
    try {
      await deleteAllNotifications();
      await refresh();
      await refreshUnread();
      toast.success("All notifications deleted");
    } catch (error) {
      console.error("Failed to delete all notifications:", error);
      toast.error("Failed to delete notifications");
    } finally {
      setIsArchiving(false);
      setIsArchiveDialogOpen(false);
    }
  };

  return (
    <DashboardTitleWrapper mainText="Notifications">
      <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread">
          <h1 className="sr-only">Notifications</h1>
          {/* One line: the kinds on the left, what to do with them on the
              right. In a narrow window the kinds drop under the buttons. */}
          {tabs.length > 0 && (
            <div className="flex shrink-0 flex-wrap-reverse items-start justify-between gap-x-4 pl-2.5 pr-2">
              <UnderlineTabs
                ariaLabel="Notification categories"
                className="before:hidden"
                value={activeTab}
                onChange={setActiveTab}
                tabs={tabs.map((tab) => ({ key: tab.tabName, label: tab.displayName ?? tab.tabName }))}
              />
              <div className="ml-auto flex h-[51px] items-center gap-2">
                <SegmentedControl
                  ariaLabel="Show notifications"
                  size="compact"
                  value={onlyUnread ? "unread" : "all"}
                  onChange={(value) => setOnlyUnread(value === "unread")}
                  options={READ_FILTER_OPTIONS}
                />
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={handleAllRead}
                  disabled={!notifications.some((n) => n.unread)}
                >
                  Mark all as read
                </Button>
                {/* Asks before it deletes; nothing to clear, nothing to press. */}
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => setIsArchiveDialogOpen(true)}
                  disabled={notifications.length === 0 || isArchiving}
                >
                  Clear all
                </Button>
                <IconButton label="Notification settings" showTitle onClick={openSettings}>
                  <Settings />
                </IconButton>
              </div>
            </div>
          )}

          {/* Notification list + detail panel */}
          <div className="flex min-h-0 flex-1 overflow-hidden rounded-t-lg border-t border-drive-border bg-drive-surface">
            {enabledTypes.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <NoNotificationsEnabled onOpenSettings={openSettings} />
              </div>
            ) : visible.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <NoNotificationsFound title={onlyUnread ? "No unread notifications" : undefined} />
              </div>
            ) : (
              <>
                <div className="w-1/2 max-w-[560px] flex-shrink-0 overflow-hidden border-r border-drive-border">
                  <NotificationList
                    notifications={visible}
                    selectedNotificationId={selectedId}
                    onSelectNotification={onItemClick}
                    onReadStatusChange={onReadToggle}
                  />
                </div>
                <div className="min-w-0 flex-1 overflow-hidden">
                  {detail ? (
                    <NotificationDetailView selectedNotification={detail} onReadStatusChange={onReadToggle} />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
                      <p className="text-body-03 text-drive-text-subtle">Select a notification to view details</p>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      <ArchiveAllConfirmationDialog
        open={isArchiveDialogOpen}
        onClose={() => setIsArchiveDialogOpen(false)}
        onConfirm={handleArchiveAllConfirm}
        loading={isArchiving}
      />
    </DashboardTitleWrapper>
  );
};

export default Notifications;
