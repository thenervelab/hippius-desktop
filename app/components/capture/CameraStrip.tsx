"use client";

import { useRef } from "react";
import { stepIndex } from "@/app/lib/capture/keyNav";

/**
 * The strip of buttons over the camera: the bubble's own while choosing, and
 * its controls window's while recording. One line above it names the button
 * under the pointer or focus, since a native `title` opens a system tooltip,
 * a window of its own that could be filmed. The arrow keys move along the
 * buttons; the page gives the strip its one Tab stop.
 */
export function CameraStrip({
  label,
  tip,
  tipId,
  className = "",
  children,
}: {
  label: string;
  /** The name shown above the strip; null hides the line. */
  tip: string | null;
  /** The line's id, for the named button's `aria-describedby`. */
  tipId: string;
  className?: string;
  children: React.ReactNode;
}) {
  const strip = useRef<HTMLDivElement | null>(null);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const buttons = Array.from(strip.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const next = stepIndex(e.key, buttons.indexOf(document.activeElement as HTMLButtonElement), buttons.length, "horizontal");
    if (next === null) return;
    e.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <>
      <span
        role="tooltip"
        id={tipId}
        aria-hidden={!tip}
        className={`pointer-events-none whitespace-nowrap rounded-md bg-black/80 px-2 py-0.5 text-[11px] font-medium text-white transition-opacity duration-100 motion-reduce:transition-none ${
          tip ? "opacity-100" : "opacity-0"
        }`}
      >
        {tip ?? ""}
      </span>
      <div
        ref={strip}
        role="toolbar"
        aria-label={label}
        onKeyDown={onKeyDown}
        className={`flex items-center gap-0.5 rounded-full bg-black/70 p-1 text-white shadow-lg backdrop-blur ${className}`}
      >
        {children}
      </div>
    </>
  );
}
