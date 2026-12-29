/**
 * Whether a key press opens the search palette: Cmd or Ctrl and F
 * anywhere, Cmd or Ctrl and K outside Settings, where K belongs to the
 * settings search (`SettingsSearchField`).
 */
export function opensSearchPalette(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  onSettings: boolean,
): boolean {
  if (!event.ctrlKey && !event.metaKey) return false;
  const key = event.key.toLowerCase();
  if (key === "f") return true;
  return key === "k" && !onSettings && !event.altKey && !event.shiftKey;
}
