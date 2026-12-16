import { useCallback, useEffect, useRef, useState } from "react";
import { stepIndex } from "@/app/lib/capture/keyNav";
import type { DeviceSource } from "@/app/lib/capture/useCaptureDevices";

/** The bar's menus, of which one is open at a time. */
export type OpenMenu = "options" | DeviceSource;

const MENU_ITEMS = '[role="menuitemradio"], [role="menuitemcheckbox"], [role="menuitem"]';

/**
 * Which of the bar's menus is open, with the refs its buttons and the open
 * menu take. An open menu owns the keyboard: Escape closes only the menu and
 * puts focus back on the button that opened it, arrows and Home / End move
 * through its items, and Return never reaches the page's "take the capture".
 */
export function useBarMenu() {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const optionsTrigger = useRef<HTMLButtonElement | null>(null);
  const cameraTrigger = useRef<HTMLButtonElement | null>(null);
  const microphoneTrigger = useRef<HTMLButtonElement | null>(null);

  const triggerFor = useCallback(
    (which: OpenMenu) =>
      which === "options" ? optionsTrigger.current : which === "camera" ? cameraTrigger.current : microphoneTrigger.current,
    [],
  );

  const closeMenu = useCallback(
    (returnFocus: boolean) => {
      if (returnFocus && menu) triggerFor(menu)?.focus();
      setMenu(null);
    },
    [menu, triggerFor],
  );

  // An open menu: focus its chosen item (or its first), so the keyboard can
  // carry on from there. A click that opened it leaves no visible ring.
  useEffect(() => {
    if (!menu) return;
    const list = menuRef.current;
    if (!list) return;
    const items = Array.from(list.querySelectorAll<HTMLElement>(MENU_ITEMS));
    (items.find((el) => el.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
  }, [menu]);

  // While a menu is open it owns the keyboard, whatever has focus (a click
  // does not focus a button in WebKit, so focus may still be on the page).
  // Capture phase on the window, ahead of the overlay page's own handler.
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
        return;
      }
      if (e.key === "Tab") {
        closeMenu(false);
        return;
      }
      const items = menuRef.current ? Array.from(menuRef.current.querySelectorAll<HTMLElement>(MENU_ITEMS)) : [];
      const next = stepIndex(e.key, items.indexOf(document.activeElement as HTMLElement), items.length, "vertical");
      if (next !== null) {
        e.preventDefault();
        e.stopPropagation();
        items[next]?.focus();
        return;
      }
      // Return picks the focused item (the button's own default action) and
      // never also takes the capture.
      if (e.key === "Enter" || e.key === " ") e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [menu, closeMenu]);

  // A click anywhere outside the open menu closes it, as a menu does. Its
  // own trigger toggles it instead.
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || triggerFor(menu)?.contains(target)) return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, [menu, triggerFor]);

  return { menu, setMenu, menuRef, optionsTrigger, cameraTrigger, microphoneTrigger };
}
