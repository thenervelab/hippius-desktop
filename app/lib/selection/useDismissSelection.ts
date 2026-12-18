"use client";

import { useEffect, useRef } from "react";

/**
 * What a click may land on without letting go of the selection: a row, the
 * toolbar that acts on it, anything floating above the page, and any control,
 * whose click means the control's own action.
 */
const KEEPS_SELECTION = [
  "[data-row-key]",
  '[role="toolbar"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  "[data-radix-popper-content-wrapper]",
  "[data-sonner-toaster]",
  "button",
  "a",
  "input",
  "label",
  "select",
  "textarea",
].join(", ");

/**
 * Clears the selection when the empty page is clicked, as Finder and the Drive
 * web app do.
 *
 * The press decides, not the click: a menu opens between the two, after which
 * the click reports `<html>` as its target and would clear the very row the
 * menu was opened for. A press made while a menu or dialog has the page only
 * closes that.
 */
export function useDismissSelection(enabled: boolean, dismiss: () => void) {
  const latest = useRef(dismiss);
  latest.current = dismiss;
  const press = useRef<{ target: Element | null; underLayer: boolean } | null>(null);

  // Always recorded: the press can be the one that makes the selection.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      press.current = {
        target: event.target instanceof Element ? event.target : null,
        underLayer:
          document.body.style.pointerEvents === "none" || document.querySelector('[role="menu"]') !== null,
      };
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onClick = (event: MouseEvent) => {
      const pressed = press.current;
      press.current = null;
      if (event.button !== 0) return;
      const fromPointer = event.detail > 0;
      if (fromPointer && pressed?.underLayer) return;
      const target = (fromPointer ? pressed?.target : null) ?? (event.target as Element | null);
      if (!target?.isConnected || target.closest(KEEPS_SELECTION)) return;
      latest.current();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [enabled]);
}
