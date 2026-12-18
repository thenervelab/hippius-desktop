"use client";

import { useEffect, useRef } from "react";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { GLASS_BUTTON, GLASS_PANEL } from "@/app/lib/capture/glass";
import { ICON_ACTION } from "./cardStyles";
import type { CardTip } from "./cardTip";

export interface MoreMenuItem {
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
}

/**
 * The card's More button and the menu it opens. The menu takes the keyboard
 * while open: focus on its first item, arrows move between items, Escape
 * closes it and gives focus back to More.
 */
export function MoreMenu({
  items,
  open,
  busy,
  tip,
  onOpen,
}: {
  items: MoreMenuItem[];
  open: boolean;
  busy: boolean;
  tip: CardTip;
  onOpen: (open: boolean) => void;
}) {
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const entries = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    entries()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onOpen(false);
        button.current?.focus();
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const list = entries();
      if (list.length === 0) return;
      e.preventDefault();
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      const step = e.key === "ArrowDown" ? 1 : -1;
      list[(at + step + list.length) % list.length]?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onOpen]);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={open}
        {...tip("more", "More")}
        onClick={() => onOpen(!open)}
        className={ICON_ACTION}
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </button>
      {open && (
        // Opens upward over the picture: the card sits at the window's
        // bottom edge, so there is no room below.
        <div
          ref={menu}
          role="menu"
          aria-label="More"
          className={`absolute bottom-10 right-0 z-10 min-w-[170px] rounded-field p-1 ${GLASS_PANEL}`}
        >
          {items.map(({ icon: Icon, label, onSelect }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                onOpen(false);
                onSelect();
              }}
              className={`flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-chip px-2.5 text-left text-[12px] ${GLASS_BUTTON}`}
            >
              <Icon aria-hidden className="size-3.5 shrink-0" /> {label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
