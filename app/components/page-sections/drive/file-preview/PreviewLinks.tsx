"use client";

import { Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { PreviewLink } from "@/app/lib/utils/preview/sanitizeMarkup";
import { openExternalLink } from "@/app/lib/utils/tauri";
import { cn } from "@/lib/utils";

/**
 * The links of a document shown in a sandboxed frame, opened from the host.
 *
 * Links inside the frame are inert by design (see
 * `SanitizeTreeResult.links`), so this is the one way to follow one: a small
 * "Links" control that lists them and opens the chosen one in the system
 * browser or mail app through `openExternalLink`, never inside the app.
 * Renders nothing for a document without links.
 */
export default function PreviewLinks({
  links,
  className,
}: {
  links: PreviewLink[];
  className?: string;
}) {
  // Open for one list only: a new document (or slide) hands in a new array,
  // so its list starts closed without an effect racing the user's click.
  const [openFor, setOpenFor] = useState<PreviewLink[] | null>(null);
  const open = openFor === links;
  const setOpen = (value: boolean) => setOpenFor(value ? links : null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const close = () => setOpenFor(null);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Stop propagation in the capture phase so Escape dismisses only the
      // Links popover instead of also closing the surrounding preview dialog.
      event.preventDefault();
      event.stopPropagation();
      close();
      triggerRef.current?.focus({ preventScroll: true });
    };

    const onOutsidePointer = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) {
        return;
      }
      close();
    };

    window.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onOutsidePointer, true);
    document.addEventListener("mousedown", onOutsidePointer, true);
    // Clicking inside a sandboxed iframe blurs the host window without firing
    // a pointer event on `document`.
    window.addEventListener("blur", close);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onOutsidePointer, true);
      document.removeEventListener("mousedown", onOutsidePointer, true);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  if (links.length === 0) return null;

  return (
    <div ref={containerRef} className={cn("pointer-events-auto relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-label={`Links in this file (${links.length})`}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium",
          "border border-grey-dark-100 bg-white/95 text-grey-30 backdrop-blur",
          "shadow-[0_4px_16px_rgba(0,0,0,0.16)] hover:text-grey-10",
          "dark:border-black-300 dark:bg-black-primary-bg/95 dark:text-grey-light-300 dark:hover:text-white",
        )}
      >
        <Link2 className="size-3.5" />
        Links
        <span className="tabular-nums text-grey-50 dark:text-grey-light-300">
          {links.length}
        </span>
      </button>
      {open ? (
        <ul
          aria-label="Links in this file"
          className={cn(
            "absolute right-0 top-10 z-10 max-h-72 w-80 overflow-y-auto rounded-[8px] p-1",
            "border border-grey-dark-100 bg-white shadow-[0_8px_24px_rgba(0,0,0,0.16)]",
            "dark:border-black-300 dark:bg-black-primary-bg",
          )}
        >
          {links.map((link) => (
            <li key={link.href}>
              <button
                type="button"
                title={link.href}
                onClick={() => {
                  setOpen(false);
                  void openExternalLink(link.href);
                }}
                className={cn(
                  "flex w-full flex-col items-start rounded-[6px] px-2.5 py-1.5 text-left",
                  "hover:bg-grey-light-700 dark:hover:bg-black-300",
                )}
              >
                <span className="w-full truncate text-xs font-medium text-grey-10 dark:text-white">
                  {link.text || link.href}
                </span>
                {link.text ? (
                  <span className="w-full truncate text-[11px] text-grey-50 dark:text-grey-light-300">
                    {link.href}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
