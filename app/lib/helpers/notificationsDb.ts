import { invoke } from "@tauri-apps/api/core";
import { isExpectedNoSessionError } from "@/app/lib/utils/errorUtils";

/** Row shape returned by the Rust `list_notifications` command (camelCase). */
export interface NotificationRow {
  id: number;
  userAddress: string;
  notificationType: string | null;
  notificationSubtype: string | null;
  titleText: string | null;
  description: string | null;
  linkText: string | null;
  link: string | null;
  isUnread: boolean;
  creationTime: number | null;
  isDeleted: boolean;
  deletedAt: number | null;
  releaseNotes: string | null;
}

/* ── Notification Preferences ── */

export async function getNotificationPreferences() {
  try {
    return await invoke<
      Array<{ id: string; label: string; description: string; enabled: boolean }>
    >("get_local_notification_preferences");
  } catch (error) {
    console.error("Failed to get notification preferences:", error);
    return [];
  }
}

export async function updateAllNotificationPreferences(
  prefMap: Record<string, boolean>,
) {
  try {
    const preferences = Object.entries(prefMap).map(([id, enabled]) => ({
      id,
      enabled,
    }));
    await invoke("update_local_notification_preferences", { preferences });
    return true;
  } catch (error) {
    console.error("Failed to update notification preferences:", error);
    return false;
  }
}

// `null` when the categories could not be read, so a failed read is never
// shown as every category being turned off. Before a session there are none.
export async function getEnabledNotificationTypes(): Promise<string[] | null> {
  try {
    return await invoke<string[]>("get_local_enabled_notification_types");
  } catch (error) {
    if (isExpectedNoSessionError(error)) return [];
    console.error("Failed to get enabled notification types:", error);
    return null;
  }
}

/* ── Notifications CRUD ── */

export async function addNotification({
  userAddress,
  notificationType,
  notificationSubtype = "",
  notificationTitleText,
  notificationDescription,
  notificationLinkText,
  notificationLink,
  notificationReleaseNotes = "",
}: {
  userAddress: string;
  notificationType: string;
  notificationSubtype?: string;
  notificationTitleText: string;
  notificationDescription: string;
  notificationLinkText: string;
  notificationLink: string;
  notificationReleaseNotes?: string;
}) {
  try {
    await invoke("add_notification", {
      userAddress,
      notificationType,
      notificationSubtype,
      titleText: notificationTitleText,
      description: notificationDescription,
      linkText: notificationLinkText,
      link: notificationLink,
      releaseNotes: notificationReleaseNotes,
    });
  } catch (error) {
    console.error("Failed to add notification:", error);
  }
}

// Rust's `list_notifications` derives the account from the signed-in session and
// ignores any caller-supplied address, so we pass none.
//
// `null` when the list could not be read, so a failure is never shown as an
// empty list. The boot gap before a session is not a failure: no rows yet.
export async function listNotifications(limit = 50): Promise<NotificationRow[] | null> {
  try {
    return await invoke<NotificationRow[]>("list_notifications", { limit });
  } catch (error) {
    if (isExpectedNoSessionError(error)) return [];
    console.error("Failed to list notifications:", error);
    return null;
  }
}

// The writes below reject when Rust refuses them, so the caller never says
// something was done that was not.

export function markRead(id: number): Promise<void> {
  return invoke("mark_notification_read", { id });
}

export function markUnread(id: number): Promise<void> {
  return invoke("mark_notification_unread", { id });
}

// Session-scoped in Rust; no caller address needed.
export function markAllRead(): Promise<void> {
  return invoke("mark_all_notifications_read");
}

// Session-scoped in Rust; no caller address needed. Deliberately rethrows on
// IPC failure (instead of returning 0) so callers can fall back to a derived
// count rather than blanking the badge on a transient error.
export async function unreadCount(): Promise<number> {
  return await invoke<number>("get_unread_count");
}

export function deleteNotification(id: number): Promise<void> {
  return invoke("delete_notification", { id });
}

// Session-scoped in Rust; no caller address needed.
export function deleteAllNotifications(): Promise<void> {
  return invoke("delete_all_notifications");
}

export async function clearAllNotifications() {
  try {
    await invoke("clear_all_notifications");
    return true;
  } catch (error) {
    console.error("Failed to clear all notifications:", error);
    return false;
  }
}

export async function updateNotificationExists(
  version: string,
): Promise<boolean> {
  try {
    return await invoke<boolean>("hippius_version_notification_exists", {
      version,
    });
  } catch (error) {
    console.error("Failed to check hippius version notification:", error);
    return false;
  }
}
