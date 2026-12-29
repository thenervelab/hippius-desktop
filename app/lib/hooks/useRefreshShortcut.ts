import { useEffect, useRef } from "react";

import { isMacPlatform } from "@/app/lib/capture/shortcutLabel";
import { modKeyHint } from "@/app/lib/utils/shortcutHint";

/** Cmd or Ctrl and R reads the list on screen again, instead of reloading the window. */
export function useRefreshShortcut(refresh: (() => void) | undefined): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  const enabled = Boolean(refresh);
  useEffect(() => {
    if (!enabled) return;
    const mac = isMacPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "r" || event.shiftKey || event.altKey) return;
      if (!(mac ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      if (!event.repeat) latest.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** The shortcut as a menu shows it. */
export function refreshShortcutHint(mac: boolean = isMacPlatform()): string {
  return modKeyHint("R", mac);
}
