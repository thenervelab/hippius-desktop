import React, { useEffect, useRef, useState } from "react";
import NotificationItem from "./NotificationItem";
import { UiNotification } from "./types";
import { isDeleteKey, stepForKey, stepSelection } from "./notificationSelection";

interface NotificationListProps {
  notifications: UiNotification[];
  selectedNotificationId: number | null;
  onSelectNotification: (id: number) => void;
  onReadStatusChange: (id: number, isUnread: boolean) => void;
  /** The arrows (and Home, End) picked another one. */
  onMoveSelection?: (id: number) => void;
  /** Delete or Backspace on the selected row. */
  onDeleteSelected?: () => void;
  /** The row being deleted from the keyboard fades out as a clicked one does. */
  fadingId?: number | null;
  /** Bumped when the list comes back into view, so the selected row is brought into it. */
  revealKey?: unknown;
}

/**
 * The left pane: it scrolls on its own, so the open notification beside it
 * never moves. One row is in the Tab order (the selected one, else the
 * first); the arrows move from there, as in Mail.
 */
const NotificationList: React.FC<NotificationListProps> = ({
  notifications,
  selectedNotificationId,
  onSelectNotification,
  onReadStatusChange,
  onMoveSelection,
  onDeleteSelected,
  fadingId = null,
  revealKey,
}) => {
  const listRef = useRef<HTMLDivElement>(null);
  // Set by a Delete from the keyboard: the focused row goes with the
  // notification, and the one that takes its place takes the focus.
  const refocusAfterDelete = useRef(false);
  // Whether the last input was the keyboard. The focused row is ringed only
  // then: a click focuses the row too (so the arrows go on from it), and
  // whether a browser rings focus given by a script is its own guess.
  const [keyboardInput, setKeyboardInput] = useState(false);
  useEffect(() => {
    const onKey = () => setKeyboardInput(true);
    const onPointer = () => setKeyboardInput(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
  const ids = notifications.map((n) => n.id);
  const selectedShown = selectedNotificationId !== null && ids.includes(selectedNotificationId);
  const tabbableId = selectedShown ? selectedNotificationId : (ids[0] ?? null);

  // Keep the selected row in view and, while the keyboard is in the list,
  // give it the focus, so the next arrow carries on from it. `nearest` only
  // scrolls when the row is cut off.
  useEffect(() => {
    const list = listRef.current;
    if (!list || selectedNotificationId === null) return;
    const row = list.querySelector<HTMLElement>(`[data-notification-id="${selectedNotificationId}"]`);
    if (!row) return;
    row.scrollIntoView?.({ block: "nearest" });
    const active = document.activeElement;
    const focusLost = refocusAfterDelete.current && (active === null || active === document.body);
    if ((list.contains(active) && !row.contains(active)) || focusLost) {
      row.querySelector<HTMLElement>("[data-notification-name]")?.focus({ preventScroll: true });
    }
    refocusAfterDelete.current = false;
  }, [selectedNotificationId, revealKey]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const step = event.metaKey || event.ctrlKey || event.altKey ? null : stepForKey(event.key);
    if (step) {
      event.preventDefault();
      const next = stepSelection(ids, selectedNotificationId, step);
      if (next !== null && next !== selectedNotificationId) (onMoveSelection ?? onSelectNotification)(next);
      return;
    }
    // Enter needs nothing here: it presses the focused row's name, which opens it.
    if (selectedNotificationId === null || !selectedShown) return;
    if (onDeleteSelected && isDeleteKey(event.nativeEvent)) {
      event.preventDefault();
      refocusAfterDelete.current = true;
      onDeleteSelected();
    }
  };

  return (
    <div
      ref={listRef}
      role="list"
      aria-label="Notifications"
      data-keyboard={keyboardInput || undefined}
      onKeyDown={handleKeyDown}
      className="group/list flex h-full flex-col overflow-y-auto overflow-x-hidden overscroll-contain"
    >
      <div className="flex flex-col gap-0.5 p-1">
        {notifications.map((notification) => (
          <NotificationItem
            key={notification.id}
            id={notification.id}
            icon={notification.icon}
            notificationType={notification.type}
            notificationSubType={notification.subType}
            notificationText={notification.title}
            notificationDescription={notification.description}
            notificationTime={notification.time}
            timestamp={notification.timestamp}
            buttonText={notification.buttonText}
            buttonLink={notification.buttonLink}
            unread={notification.unread}
            selected={notification.id === selectedNotificationId}
            tabbable={notification.id === tabbableId}
            fading={notification.id === fadingId}
            onClick={() => onSelectNotification(notification.id)}
            onReadStatusChange={onReadStatusChange}
          />
        ))}
      </div>
    </div>
  );
};

export default NotificationList;
