// The calls that change a link, apart from the read-only Insights wrappers in
// `shareInsights.ts`. The capture windows import that module, and these
// commands are main-window-only (`src-tauri/src/ipc_guard.rs`): kept there,
// the guard test (`mainWindowOnlyCommands.test.ts`) would see every capture
// window as able to call them.

import { invoke } from "@tauri-apps/api/core";

import type { LinkSettingsChange, NotificationPreferences, VisitEmails } from "./shareInsights";

/**
 * Flip some of a link's switches. Only the switches in `change` are sent, so
 * a change made from a screen that is a moment out of date can never put
 * back a switch it did not touch.
 */
export function setLinkSettings(shareToken: string, change: LinkSettingsChange): Promise<void> {
  return invoke<void>("share_set_link_settings", { shareToken, change });
}

export function deleteShareComment(shareToken: string, commentId: string): Promise<void> {
  return invoke<void>("share_delete_comment", { shareToken, commentId });
}

export function setNotificationPreferences(preferences: NotificationPreferences): Promise<void> {
  return invoke<void>("share_set_notification_preferences", { preferences });
}

export function setLinkVisitEmails(shareToken: string, visits: VisitEmails): Promise<void> {
  return invoke<void>("share_set_link_visit_emails", { shareToken, visits });
}
