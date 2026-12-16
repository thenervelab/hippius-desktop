/**
 * Human-facing display name for a notification category.
 *
 * The stored category *key* — the Rust preference `label` and the matching
 * `notification_type` on each row (e.g. `"Files"`) — is also the key the
 * visibility filter matches on (`buildNotificationView`), so it must NOT be
 * renamed at the data layer. Display names are pure presentation and live here.
 *
 * `"Files"` is surfaced to users as `"Drive"`. Centralising this keeps the
 * settings dialog, the settings page, and the bell/page category filters showing
 * one consistent name instead of the earlier mix of "Files" and "Storage".
 * `"Credits"` is surfaced as `"Account balance"`, what the app calls the money
 * on the account everywhere else. A name in Title Case ("Link Activity") is
 * shown in sentence case ("Link activity"), like every other label.
 */
const CATEGORY_DISPLAY_NAMES: Record<string, string> = {
  Files: "Drive",
  Credits: "Account balance",
};

/** "Link Activity" to "Link activity": a later word that only starts with a capital is lowered. */
function sentenceCase(name: string): string {
  return name.replace(/(\s)([A-Z])([a-z]+)\b/g, (_, space: string, first: string, rest: string) => `${space}${first.toLowerCase()}${rest}`);
}

/** Display name for a category key; the key itself (in sentence case) is returned when unmapped. */
export function notificationCategoryLabel(category: string): string {
  return CATEGORY_DISPLAY_NAMES[category] ?? sentenceCase(category);
}

/** One line for a category in the settings dialog, where the stored one only repeats the name. */
const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  credits: "Low balance warnings and top ups.",
  files: "When files finish syncing, and when a sync fails.",
  "link activity": "New views on your share links.",
};

/**
 * The line shown under a category's name, or `null` for none. The stored text
 * ("Notifications for credits") often says only the name again; it is replaced
 * by a useful line, or left out, and any other stored text is kept as it is.
 */
export function notificationCategoryDescription(label: string, stored: string): string | null {
  const own = CATEGORY_DESCRIPTIONS[label.trim().toLowerCase()];
  if (own) return own;
  const text = stored.trim();
  if (text === "" || /^notifications? for \S+(\s\S+)?\.?$/i.test(text)) return null;
  return text;
}
