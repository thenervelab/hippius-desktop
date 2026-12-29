import { isMacPlatform } from "./isMacPlatform";

/**
 * A Cmd or Ctrl shortcut as the app writes it everywhere: "⌘N" on a Mac,
 * "Ctrl+N" on Windows and Linux. One spelling for menus, tooltips and the
 * search field's hint, so the same key is never written three ways.
 */
export function modKeyHint(key: string, mac: boolean = isMacPlatform()): string {
  const shown = key.length === 1 ? key.toUpperCase() : key;
  return mac ? `\u2318${shown}` : `Ctrl+${shown}`;
}

/** The same shortcut for `aria-keyshortcuts`: "Meta+N" or "Control+N". */
export function modKeyAria(key: string, mac: boolean = isMacPlatform()): string {
  const shown = key.length === 1 ? key.toUpperCase() : key;
  return mac ? `Meta+${shown}` : `Control+${shown}`;
}
