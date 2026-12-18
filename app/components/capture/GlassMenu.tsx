"use client";

import { Check } from "lucide-react";
import { GLASS_FOCUS, GLASS_MUTED } from "@/app/lib/capture/glass";

/** A group's heading in a menu on the dark glass (the capture bar's, the recording pill's). */
export function GlassMenuHeading({ children }: { children: React.ReactNode }) {
  return (
    <p className={`px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.06em] ${GLASS_MUTED}`}>{children}</p>
  );
}

/**
 * One choice in a menu on the dark glass, its check mark in front. While
 * `disabled` it does nothing but keeps the focus a `disabled` button would
 * lose, so the arrow keys still move from it.
 */
export function GlassMenuRow({
  checked,
  disabled = false,
  role = "menuitemradio",
  onSelect,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  role?: "menuitemradio" | "menuitemcheckbox";
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      aria-disabled={disabled || undefined}
      tabIndex={-1}
      onClick={() => {
        if (!disabled) onSelect();
      }}
      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-drive-text-body hover:bg-white/10 focus-visible:bg-white/10 ${GLASS_FOCUS}`}
    >
      <span className="grid size-4 shrink-0 place-items-center">{checked && <Check className="size-3.5" aria-hidden />}</span>
      <span className="min-w-0 truncate">{children}</span>
    </button>
  );
}
