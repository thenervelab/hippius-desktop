import React from "react";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

interface CheckboxProps {
  checked: boolean;
  onChange?: () => void;
  disabled?: boolean;
  className?: string;
  size?: "sm" | "md";
  /** Accessible name; pass it whenever the checkbox has no visible label. */
  ariaLabel?: string;
  /**
   * "Some, but not all" — drawn as a dash and announced as `mixed`.
   *
   * Used where one control summarises several values that disagree: the
   * multi-item share dialog's General access block, and a select-all header
   * over a partial selection. Takes precedence over `checked` for both the
   * glyph and the ARIA state, since a box cannot be ticked and mixed at once.
   */
  indeterminate?: boolean;
}

const Checkbox: React.FC<CheckboxProps> = React.memo(
  ({
    checked,
    onChange,
    disabled = false,
    className,
    size = "sm",
    ariaLabel,
    indeterminate = false,
  }) => {
    const interactive = Boolean(onChange) && !disabled;
    const sizeClasses = size === "sm" ? "size-[14px]" : "size-4";
    const iconSize = size === "sm" ? "size-[10px]" : "size-3";
    const borderRadius = size === "sm" ? "rounded-[3.5px]" : "rounded-[4px]";
    // Mixed shares the filled treatment with checked — it is a form of "on",
    // and rendering it like an empty box would read as "nothing selected".
    const filled = checked || indeterminate;

    return (
      <span
        className={cn(
          "flex items-center justify-center transition-colors",
          sizeClasses,
          borderRadius,
          filled
            ? "border border-primary-50 bg-primary-50 text-grey-light-100"
            : "border-grey-10/[0.27] bg-grey-10/[0.07] text-transparent dark:border-white/[0.27] dark:bg-white/[0.07]",
          disabled && "opacity-50 cursor-not-allowed",
          onChange && !disabled && "cursor-pointer",
          className,
        )}
        style={filled ? undefined : { borderWidth: "0.875px" }}
        onClick={
          interactive
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                onChange?.();
              }
            : undefined
        }
        // Keyboard parity with a native checkbox: focusable when interactive,
        // toggled with Space or Enter.
        tabIndex={interactive ? 0 : undefined}
        onKeyDown={
          interactive
            ? (e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange?.();
                }
              }
            : undefined
        }
        role={onChange ? "checkbox" : undefined}
        aria-checked={
          onChange ? (indeterminate ? "mixed" : checked) : undefined
        }
        aria-disabled={onChange ? disabled : undefined}
        aria-label={ariaLabel}
      >
        {indeterminate ? (
          <Minus className={iconSize} strokeWidth={3} />
        ) : checked ? (
          <Check className={iconSize} strokeWidth={3} />
        ) : null}
      </span>
    );
  },
);

Checkbox.displayName = "Checkbox";

export default Checkbox;
