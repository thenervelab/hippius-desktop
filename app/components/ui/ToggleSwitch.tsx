"use client";

import { cn } from "@/lib/utils";

interface ToggleSwitchProps {
  checked: boolean;
  // eslint-disable-next-line no-unused-vars
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Accessible name; the visible label lives next to the switch. */
  ariaLabel: string;
  /** The id of a line that says more about the switch, read after its name. */
  ariaDescribedBy?: string;
  /**
   * Keep a disabled switch focusable (`aria-disabled` rather than
   * `disabled`), so focus stays on it while a change it made is saving.
   */
  focusableWhenDisabled?: boolean;
  className?: string;
}

/**
 * The design's on/off switch: a small square track with a bar that moves
 * across it, accent when on. A `role="switch"` button; the visible label
 * lives next to it. The button is a 24px square around the track, so it
 * is easier to hit than the track alone.
 */
export default function ToggleSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
  ariaDescribedBy,
  focusableWhenDisabled = false,
  className,
}: ToggleSwitchProps) {
  const soft = focusableWhenDisabled && disabled;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      disabled={soft ? undefined : disabled}
      aria-disabled={soft || undefined}
      onClick={() => {
        if (!soft) onChange(!checked);
      }}
      className={cn(
        "touch-hit relative inline-flex size-6 shrink-0 items-center justify-center rounded-md outline-none",
        "focus-visible:ring-2 focus-visible:ring-drive-accent/40",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-[19px] w-[22px] items-center rounded-[4px] border-[1.2px] p-[2px] transition-colors",
          checked ? "border-drive-accent" : "border-drive-text-subtle",
        )}
      >
        <span
          className={cn(
            "h-[13px] w-[8.5px] rounded-[2px] transition-[transform,background-color] duration-150 motion-reduce:transition-none",
            checked
              ? "translate-x-[7.1px] bg-drive-accent"
              : "translate-x-0 bg-drive-text-subtle",
          )}
        />
      </span>
    </button>
  );
}
