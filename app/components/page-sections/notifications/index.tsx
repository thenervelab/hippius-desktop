"use client";

import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/app/lib/utils";
import IconButton from "@/components/ui/IconButton";
import SegmentedControl from "@/components/ui/SegmentedControl";
import UnderlineTabs from "@/components/ui/tabs/UnderlineTabs";
import { Bell, ChevronLeft, Settings } from "lucide-react";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
import NotificationList from "./NotificationList";
import NotificationDetailView from "./NotificationDetailView";
import NoNotificationsFound from "./NoNotificationsFound";
import NoNotificationsEnabled from "./NoNotificationsEnabled";
import NotificationsLoadError from "./NotificationsLoadError";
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
import { useDeleteNotification } from "./useDeleteNotification";
import { selectionAfterRemoval, STACK_BELOW_PX } from "./notificationSelection";
import { useStackedPanes } from "./useStackedPanes";

const READ_FILTER_OPTIONS = [
  { label: "All", value: "all" },
  { label: "Unread", value: "unread" },
] as const;

const Notifications = () => {
  const [activeTab, setActiveTab] = useState("All");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [onlyUnread, setOnlyUnreadState] = useState(false);
  // Opened while only unread ones show: they stay in the list (read now)
  // until the filter changes, so the row in the detail never vanishes from
  // under it and the arrows go on from where it was.
  const [keptUnderUnread, setKeptUnderUnread] = useState<ReadonlySet<number>>(() => new Set());
  // In a narrow panel one pane shows at a time; this says it is the detail.
  const [detailShown, setDetailShown] = useState(false);
  const panesRef = useRef<HTMLDivElement>(null);
  const stacked = useStackedPanes(panesRef, STACK_BELOW_PX);
  const [isArchiveDialogOpen, setIsArchiveDialogOpen] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const router = useRouter();
  const openSettings = () => router.push("/settings?section=notifications");
  const [enabledTypes] = useAtom(enabledNotificationTypesAtom);
  const refreshEnabledTypes = useSetAtom(refreshEnabledTypesAtom);

  const searchParams = useSearchParams();
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);

  const { notifications, loadFailed, refresh, markRead, markUnread, markAllRead } =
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

  const setOnlyUnread = (value: boolean) => {
    setOnlyUnreadState(value);
    setKeptUnderUnread(new Set());
  };

  useEffect(() => {
    const raw = searchParams.get("selected");
    if (!raw) return;
    const id = Number(raw);
    if (Number.isNaN(id)) return;
    setSelectedId(id);
    setDetailShown(true);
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
    .filter((n) => !onlyUnread || n.unread || keptUnderUnread.has(n.id));
  const visibleIds = visible.map((n) => n.id);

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

  // Showing one in the detail opens it: it is read, and a held-delete or
  // empty-drive one also brings back the banner the user put away
  // ("Decide later", "Keep my files").
  const openNotification = (id: number) => {
    const buttonLink = items.find((n) => n.id === id)?.buttonLink;
    if (!revealHeldDelete(buttonLink)) revealEmptyRemote(buttonLink);
    if (onlyUnread) setKeptUnderUnread((kept) => (kept.has(id) ? kept : new Set(kept).add(id)));
    void readOnOpening(id);
    setSelectedId(id);
  };

  // Whether the detail pane is on screen: always beside a wide list, and
  // in a narrow panel only once one was opened (until Back).
  const detailOnScreen = !stacked || detailShown;

  const onItemClick = (id: number) => {
    openNotification(id);
    setDetailShown(true);
  };

  // The arrows show the next one where the detail is on screen. On the
  // stacked list they only move the mark; Enter or a click opens it.
  const onMoveSelection = (id: number) => {
    if (detailOnScreen) openNotification(id);
    else setSelectedId(id);
  };

  const { deleting: deletingSelected, remove: removeSelected } = useDeleteNotification(selectedId ?? undefined);

  // When the selected one goes (Delete, its menu, the row's bin), the one
  // that took its place is selected, as in Mail. Only for a row this page
  // has shown: a notification asked for by a link may simply not be loaded yet.
  const selectedAt = useRef<{ id: number; index: number } | null>(null);
  useEffect(() => {
    if (selectedId === null) {
      selectedAt.current = null;
      return;
    }
    const index = visibleIds.indexOf(selectedId);
    if (index >= 0) {
      selectedAt.current = { id: selectedId, index };
      return;
    }
    if (notifications.some((n) => n.id === selectedId)) return;
    const last = selectedAt.current;
    if (!last || last.id !== selectedId) return;
    selectedAt.current = null;
    const next = selectionAfterRemoval(visibleIds, last.index);
    if (next === null) {
      setSelectedId(null);
      setDetailShown(false);
    } else if (detailOnScreen) {
      openNotification(next);
    } else {
      setSelectedId(next);
    }
    // Runs on a change of the list or the selection; the handlers it calls are
    // rebuilt every render and read nothing those two do not cover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, visibleIds.join(","), notifications]);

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

  // A stacked detail shows only for a notification that is there to show.
  const showDetailPane = stacked && detailShown && detail !== null;

  // Back to the list: the row stays marked and takes the keyboard again.
  const closeStackedDetail = () => {
    setDetailShown(false);
    requestAnimationFrame(() => {
      panesRef.current
        ?.querySelector<HTMLElement>(`[data-notification-id="${selectedId}"] [data-notification-name]`)
        ?.focus({ preventScroll: true });
    });
  };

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
    <DashboardTitleWrapper mainText="Notifications" info={PAGE_INFO.notifications}>
      {/* The page fills the window and never scrolls; the list and the open
          notification each scroll inside it, so the one clicked is always in
          view. A basis of 0px, not flex-1's 0%: the page column has no height
          of its own, and against it a percentage means "as tall as the list"
          (the chat page's fix). */}
      <div className="flex min-h-0 w-full shrink-0 grow basis-[0px] flex-col px-3 pb-3">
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

          {/* A read that failed over a list kept from before: one line. */}
          {loadFailed && enabledTypes.length > 0 && visible.length > 0 && (
            <NotificationsLoadError inline onRetry={refresh} />
          )}

          {/* The list and the open notification, side by side; in a narrow
              panel one at a time (useStackedPanes). */}
          <div
            ref={panesRef}
            className="flex min-h-0 flex-1 overflow-hidden rounded-t-lg border-t border-drive-border bg-drive-surface"
          >
            {enabledTypes.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <NoNotificationsEnabled onOpenSettings={openSettings} />
              </div>
            ) : visible.length === 0 && loadFailed ? (
              <div className="flex flex-1 items-center justify-center">
                <NotificationsLoadError onRetry={refresh} />
              </div>
            ) : visible.length === 0 ? (
              <div className="flex flex-1 items-center justify-center">
                <NoNotificationsFound title={onlyUnread ? "No unread notifications" : undefined} />
              </div>
            ) : (
              <>
                {/* Hidden, not unmounted, while a stacked detail shows: Back
                    finds the list as it was left. */}
                <div
                  className={cn(
                    "min-h-0 overflow-hidden",
                    stacked ? "w-full" : "w-1/2 max-w-[560px] flex-shrink-0 border-r border-drive-border",
                    stacked && showDetailPane && "hidden",
                  )}
                >
                  <NotificationList
                    notifications={visible}
                    selectedNotificationId={selectedId}
                    onSelectNotification={onItemClick}
                    onMoveSelection={onMoveSelection}
                    onDeleteSelected={() => void removeSelected()}
                    fadingId={deletingSelected ? selectedId : null}
                    onReadStatusChange={onReadToggle}
                    revealKey={showDetailPane}
                  />
                </div>
                {(!stacked || showDetailPane) && (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    {stacked && (
                      <div className="flex h-10 shrink-0 items-center border-b border-drive-border px-1.5">
                        <Button variant="ghost" size="xs" onClick={closeStackedDetail}>
                          <ChevronLeft className="size-4" aria-hidden />
                          Notifications
                        </Button>
                      </div>
                    )}
                    {detail ? (
                      // Keyed by the notification, so each one opens at its own top.
                      <div className="min-h-0 flex-1">
                        <NotificationDetailView
                          key={detail.id}
                          selectedNotification={detail}
                          onReadStatusChange={onReadToggle}
                        />
                      </div>
                    ) : (
                      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                        <p className="text-body-03 text-drive-text-subtle">Select a notification to view details</p>
                      </div>
                    )}
                  </div>
                )}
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
