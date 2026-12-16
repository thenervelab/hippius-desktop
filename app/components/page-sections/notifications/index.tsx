"use client";

import React, { useEffect, useState, useMemo, useCallback } from "react";
import { Button } from "@/components/ui/button";
import SegmentedControl from "@/components/ui/SegmentedControl";
import UnderlineTabs from "@/components/ui/tabs/UnderlineTabs";
import { Settings } from "lucide-react";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import NotificationList from "./NotificationList";
import NotificationDetailView from "./NotificationDetailView";
import NoNotificationsFound from "./NoNotificationsFound";
import NoNotificationsEnabled from "./NoNotificationsEnabled";
import NotificationsSettingsDialog from "./NotificationsSettingsDialog";
import { toast } from "sonner";
import { useSetAtom, useAtom } from "jotai";
import {
  refreshUnreadCountAtom,
  enabledNotificationTypesAtom,
  refreshEnabledTypesAtom,
} from "@/components/page-sections/notifications/notificationStore";
import { UiNotification } from "./types";
import { useNotifications } from "@/lib/hooks/useNotifications";
import { useSearchParams } from "next/navigation";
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
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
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

  useEffect(() => {
    const raw = searchParams.get("selected");
    if (!raw) return;
    const id = Number(raw);
    if (Number.isNaN(id)) return;
    setSelectedId(id);
    markRead(id).then(() => { refreshUnread(); });
    const params = new URLSearchParams(searchParams.toString());
    params.delete("selected");
    window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}`);
  }, [searchParams, markRead, refreshUnread]);

  const items: UiNotification[] = notifications.map((n) => ({
    ...n,
    icon: iconMap[n.type] ?? (() => null),
  }));

  const visible = items
    .filter((n) => activeTab === "All" || n.type === activeTab)
    .filter((n) => !onlyUnread || n.unread);

  const onReadToggle = async (id: number, unread: boolean) => {
    if (unread) await markUnread(id);
    else await markRead(id);
    toast.success(unread ? "Marked as unread" : "Marked as read");
    refreshUnread();
  };

  const onItemClick = (id: number) => {
    // A held-delete or empty-drive row also brings back the banner the
    // user put away ("Decide later", "Keep my files").
    const buttonLink = items.find((n) => n.id === id)?.buttonLink;
    if (!revealHeldDelete(buttonLink)) revealEmptyRemote(buttonLink);
    markRead(id).then(refreshUnread);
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
    await markAllRead();
    toast.success("All notifications marked as read");
    refreshUnread();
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
      console.log("Delete all notifications error:", error);
      toast.error("Failed to delete notifications");
    } finally {
      setIsArchiving(false);
      setIsArchiveDialogOpen(false);
    }
  };

  const handleRefreshNotifications = useCallback(() => { refresh(); }, [refresh]);

  return (
    <DashboardTitleWrapper mainText="Notifications">
      <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-drive-border bg-drive-row-unread">
          {/* The top bar names the page, so the line starts with the filter. */}
          <h1 className="sr-only">Notifications</h1>
          {tabs.length > 0 && (
            <div className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 p-2.5">
              <SegmentedControl
                ariaLabel="Show notifications"
                size="compact"
                value={onlyUnread ? "unread" : "all"}
                onChange={(value) => setOnlyUnread(value === "unread")}
                options={READ_FILTER_OPTIONS}
              />
              <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-8 whitespace-nowrap px-3 text-sm"
                  onClick={handleAllRead}
                  disabled={!notifications.some((n) => n.unread)}
                >
                  Mark all as read
                </Button>
                {/* Opens a confirmation before `deleteAllNotifications`.
                 *  Disabled when there is nothing to clear. */}
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-8 whitespace-nowrap px-3 text-sm"
                  onClick={() => setIsArchiveDialogOpen(true)}
                  disabled={notifications.length === 0 || isArchiving}
                >
                  Clear all
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-8 gap-1.5 whitespace-nowrap px-3 text-sm"
                  onClick={() => setIsSettingsOpen(true)}
                >
                  <Settings className="size-4" aria-hidden />
                  Notification settings
                </Button>
              </div>
            </div>
          )}

          {tabs.length > 0 && (
            <UnderlineTabs
              ariaLabel="Notification categories"
              className="px-3"
              value={activeTab}
              onChange={setActiveTab}
              tabs={tabs.map((tab) => ({ key: tab.tabName, label: tab.displayName ?? tab.tabName }))}
            />
          )}

          {/* Notification list + detail panel */}
          <div className="flex min-h-0 flex-1 overflow-hidden border-t border-drive-border bg-drive-surface">
            {enabledTypes.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <NoNotificationsEnabled onOpenSettings={() => setIsSettingsOpen(true)} />
              </div>
            ) : visible.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <NoNotificationsFound title={onlyUnread ? "No unread notifications" : undefined} />
              </div>
            ) : (
              <>
                <div className="w-1/2 flex-shrink-0 overflow-hidden border-r border-drive-border">
                  <NotificationList
                    notifications={visible}
                    selectedNotificationId={selectedId}
                    onSelectNotification={onItemClick}
                    onReadStatusChange={onReadToggle}
                    onRefresh={handleRefreshNotifications}
                  />
                </div>
                <div className="w-1/2 flex-shrink-0 overflow-hidden">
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

      <NotificationsSettingsDialog
        open={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
    </DashboardTitleWrapper>
  );
};

export default Notifications;
