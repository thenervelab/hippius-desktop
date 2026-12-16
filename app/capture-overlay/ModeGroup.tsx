"use client";

import { useRef } from "react";
import { GLASS_FOCUS } from "@/app/lib/capture/glass";
import { stepIndex } from "@/app/lib/capture/keyNav";
import { MODE_ICON } from "@/app/lib/capture/modes";
import type { useBarTooltip } from "@/app/components/capture/BarTooltip";
import type { BarMode } from "./barText";

/**
 * One kind's modes on the bar, as a radio group: one Tab stop, and the arrow
 * keys move and pick.
 */
export default function ModeGroup({
  entries,
  label,
  isActive,
  onPick,
  tipProps,
}: {
  entries: BarMode[];
  label: string;
  isActive: (entry: BarMode) => boolean;
  onPick: (entry: BarMode) => void;
  tipProps: ReturnType<typeof useBarTooltip>["tipProps"];
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const active = entries.findIndex(isActive);
  // Roving focus: one stop per group, on the chosen mode (else the first).
  const tabStop = active < 0 ? 0 : active;

  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = refs.current.findIndex((el) => el === document.activeElement);
    const next = stepIndex(e.key, at, entries.length, "both");
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
    // A disabled mode takes focus (so its reason is read) but is not picked.
    if (!entries[next].unavailable) onPick(entries[next]);
  };

  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-0.5" onKeyDown={onKeyDown}>
      {entries.map((entry, i) => {
        const Icon = MODE_ICON[entry.mode];
        const checked = i === active;
        return (
          <button
            key={`${entry.kind}-${entry.mode}`}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={entry.label}
            // aria-disabled, not disabled: a disabled button gets no hover,
            // so its tooltip would never say why. A click puts the reason on
            // the hint line, which is a live region.
            aria-disabled={entry.unavailable ? true : undefined}
            // The bar's own tooltip, never a native `title` (BarTooltip.tsx).
            {...tipProps(`${entry.kind}-${entry.mode}`, { label: entry.label, detail: entry.unavailable ?? undefined })}
            tabIndex={i === tabStop ? 0 : -1}
            onClick={() => onPick(entry)}
            className={`relative grid h-9 w-10 place-items-center rounded-lg transition-colors ${GLASS_FOCUS} ${
              entry.unavailable
                ? "cursor-default text-white/40"
                : checked
                  ? "bg-white/20 text-white"
                  : "text-white/80 hover:bg-white/10 hover:text-white"
            }`}
          >
            <Icon className="size-[18px]" strokeWidth={1.8} />
            {entry.kind === "recording" && (
              // A soft halo in the glass's own colour, not an opaque ring,
              // so no dark rim shows around the dot over a light desktop.
              <span
                aria-hidden
                className={`absolute bottom-[7px] right-[8px] size-[7px] rounded-full shadow-[0_0_0_2px_rgba(28,29,33,0.85)] ${
                  entry.unavailable ? "bg-white/40" : "bg-drive-danger-solid"
                }`}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
