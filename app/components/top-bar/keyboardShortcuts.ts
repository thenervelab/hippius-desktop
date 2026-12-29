import { enterKeyName } from "@/app/lib/capture/shortcutLabel";
import { modKeyHint } from "@/app/lib/utils/shortcutHint";

export interface ShortcutRow {
  /** What the keys do, in a few words. */
  action: string;
  /** Each way to press it ("⌘F", "⌘K"), shown as separate keys. */
  keys: string[];
}

export interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

/**
 * Every keyboard shortcut the main window answers, for Help, Keyboard
 * shortcuts. Each row names a handler that exists: `searchShortcut.ts`,
 * `SidebarNewButton`, `SettingsShortcut`, `TopBarTitle`, `FolderSearch`,
 * `useRefreshShortcut`, `RowSelection` and `DriveMoveProvider`. A shortcut
 * added there belongs here too.
 */
export function keyboardShortcutGroups(mac: boolean): ShortcutGroup[] {
  const shift = mac ? "\u21e7" : "Shift+";
  return [
    {
      title: "Anywhere",
      rows: [
        { action: "Search files", keys: [modKeyHint("F", mac), modKeyHint("K", mac)] },
        { action: "New", keys: [modKeyHint("N", mac)] },
        { action: "Settings", keys: [modKeyHint(",", mac)] },
        { action: "Hide or show the sidebar", keys: [modKeyHint("\\", mac)] },
      ],
    },
    {
      title: "In a folder",
      rows: [
        { action: "Search this folder", keys: ["/"] },
        { action: "Refresh", keys: [modKeyHint("R", mac)] },
        { action: "Move between files", keys: ["\u2191", "\u2193"] },
        { action: "Pick several in a row", keys: [`${shift}\u2191`, `${shift}\u2193`] },
        { action: "Pick everything", keys: [modKeyHint("A", mac)] },
        { action: "Open", keys: [enterKeyName(mac)] },
        { action: "Rename", keys: ["F2"] },
        { action: "Move", keys: ["M"] },
        { action: "Clear the selection", keys: ["Esc"] },
      ],
    },
  ];
}
