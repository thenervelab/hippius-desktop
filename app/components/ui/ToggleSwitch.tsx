"use client";

import { cn } from "@/lib/utils";

interface ToggleSwitchProps {
  checked: boolean;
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
 * The on/off switch: a track twice as wide as it is tall with a square knob
 * that slides across it, in the design's rounded-rectangle shapes. Off, a grey
 * outline and knob; on, the track fills with the accent and the knob turns
 * white, so on and off read apart at a glance in light and dark. (The design's
 * 22px square drew both states as an outline with a bar inside, which read as
 * a checkbox rather than a switch.) A `role="switch"` button, its visible label
 * beside it; the button is 24px tall around the track, easier to hit than the
 * track alone.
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
        "touch-hit relative inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md px-[3px] outline-none",
        "focus-visible:ring-2 focus-visible:ring-drive-accent/40",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-[19px] w-[34px] items-center rounded-[5px] border-[1.2px] p-[2px] transition-colors duration-150 motion-reduce:transition-none",
          checked ? "border-drive-accent bg-drive-accent" : "border-drive-text-subtle bg-transparent",
        )}
      >
        <span
          className={cn(
            "size-3 rounded-[3px] transition-[transform,background-color] duration-150 motion-reduce:transition-none",
            checked ? "translate-x-[15.6px] bg-white" : "translate-x-0 bg-drive-text-subtle",
          )}
        />
      </span>
    </button>
  );
}
