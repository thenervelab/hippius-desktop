"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedControlOption<T extends string> {
  label: React.ReactNode;
  value: T;
  /** Not choosable on its own; stays focusable and hoverable so `title` can say why. */
  disabled?: boolean;
  /** Shown on hover, such as why the option is disabled. */
  title?: string;
  /**
   * The option's name when its label is only an icon (the `icon` size).
   * Also shown as the native tooltip.
   */
  ariaLabel?: string;
}

interface SegmentedControlProps<T extends string> {
  ariaLabel: string;
  disabled?: boolean;
  fullWidth?: boolean;
  /**
   * @deprecated The design dropped the dot beside each label. Accepted so
   * existing callers compile; it no longer draws anything.
   */
  showActiveIndicator?: boolean;
  // eslint-disable-next-line no-unused-vars -- callback parameter documents the contract.
  onChange: (value: T) => void;
  options: readonly SegmentedControlOption<T>[];
  value: T | null;
  /**
   * `default` is the labelled control. `icon` is the compact icon-only one of
   * the design (list/grid view, theme picker): 24px squares in a grey track.
   * `compact` is the design's small labelled switch beside a panel's title
   * (File types / Upload sources): a 29px track, 12px labels, each option as
   * wide as its label.
   */
  size?: "default" | "icon" | "compact";
  /**
   * Tab semantics (`tablist`, `tab`, `aria-selected`) for a control that
   * switches what a panel under it shows, such as a dialog's payment
   * methods. Left out, each option is a pressed or unpressed button.
   *
   * As tabs the list is one Tab stop, the selected tab, and the arrow keys,
   * Home and End move between tabs (the WAI-ARIA tabs pattern).
   */
  tabs?: boolean;
  /**
   * With `tabs`: `auto` selects a tab as the arrows reach it; `manual` only
   * moves focus, and Enter or Space selects. Manual suits tabs that each
   * open a page of their own, so arrowing past one does not navigate.
   */
  activation?: "auto" | "manual";
  /**
   * Labelled control only: each option as wide as its label, any spare
   * width shared out, so long labels fit a narrow phone instead of being cut
   * to equal columns. The thumb follows the chosen option's measured box.
   */
  fitLabels?: boolean;
  className?: string;
}

/**
 * Arrow keys, Home and End across a tablist: focus the next choosable tab
 * and, with automatic activation, select it. Wraps at both ends.
 */
function tabKeyDown<T extends string>(
  event: React.KeyboardEvent<HTMLButtonElement>,
  options: readonly SegmentedControlOption<T>[],
  from: number,
  activate: ((value: T) => void) | null,
) {
  const enabled = options
    .map((option, i) => (option.disabled ? -1 : i))
    .filter((i) => i >= 0);
  if (enabled.length === 0) return;
  const at = enabled.indexOf(from);
  let next: number | undefined;
  if (event.key === "ArrowRight") next = enabled[(at + 1) % enabled.length];
  else if (event.key === "ArrowLeft")
    next = enabled[(at - 1 + enabled.length) % enabled.length];
  else if (event.key === "Home") next = enabled[0];
  else if (event.key === "End") next = enabled[enabled.length - 1];
  if (next === undefined) return;
  event.preventDefault();
  const list = event.currentTarget.closest('[role="tablist"]');
  list?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  activate?.(options[next]!.value);
}

/** The grey track the options sit in. */
export const SEGMENTED_TRACK_CLASS =
  "relative gap-1 rounded-md border border-drive-border bg-grey-primary-bg p-1 shadow-bevel dark:bg-black-primary-bg dark:shadow-none";

/** The raised square under the picked option. */
export const THUMB_CLASS =
  "border border-drive-border bg-grey-light-300 shadow-[0px_8.429px_3.065px_0px_rgba(0,0,0,0.01),0px_4.597px_3.065px_0px_rgba(0,0,0,0.04),0px_2.299px_2.299px_0px_rgba(0,0,0,0.08),0px_0.766px_0.766px_0px_rgba(0,0,0,0.09)] dark:border-black-100 dark:bg-black-400 dark:shadow-[0px_1px_0px_0px_rgba(255,255,255,0.06)]";

export function SegmentedControl<T extends string>({
  ariaLabel,
  disabled,
  fullWidth,
  onChange,
  options,
  value,
  size = "default",
  tabs = false,
  activation = "auto",
  fitLabels = false,
  className,
}: SegmentedControlProps<T>) {
  /** A tab's roving tab stop and keys, or nothing for plain buttons. */
  const tabProps = (index: number, active: boolean) =>
    tabs
      ? {
          tabIndex: active || (value === null && index === 0) ? 0 : -1,
          onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) =>
            tabKeyDown(
              event,
              options,
              index,
              activation === "auto" && !disabled ? onChange : null,
            ),
        }
      : {};
  const trackRef = useRef<HTMLDivElement>(null);
  const [thumbBox, setThumbBox] = useState<{ left: number; width: number } | null>(null);
  const chosenIndex = Math.max(
    options.findIndex((option) => option.value === value),
    0,
  );
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!fitLabels || !track) return;
    const measure = () => {
      const button = track.querySelectorAll<HTMLElement>(":scope > button")[chosenIndex];
      if (button) setThumbBox({ left: button.offsetLeft, width: button.offsetWidth });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, [fitLabels, chosenIndex, options.length]);

  if (size === "icon") {
    return (
      <div
        role="group"
        aria-label={ariaLabel}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-md bg-drive-shell p-[3px] dark:bg-black-primary-bg",
          disabled && "opacity-50",
          className,
        )}
      >
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              aria-label={option.ariaLabel}
              aria-disabled={option.disabled || undefined}
              aria-pressed={active}
              title={option.title ?? option.ariaLabel}
              onClick={() => {
                if (!option.disabled) onChange(option.value);
              }}
              className={cn(
                "relative flex size-[25px] items-center justify-center rounded-[3px] border border-transparent transition-[background-color,border-color,color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed [&_svg]:size-3",
                active
                  ? cn(THUMB_CLASS, "text-black-900 dark:text-grey-light-100")
                  : "text-black-900 opacity-50 hover:opacity-100 dark:text-grey-light-100",
                option.disabled && "cursor-not-allowed opacity-40 hover:opacity-40",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    );
  }

  if (size === "compact") {
    return (
      <div
        role={tabs ? "tablist" : "group"}
        aria-label={ariaLabel}
        className={cn(
          "inline-flex h-[29px] shrink-0 items-center gap-[3.5px] rounded-md bg-drive-shell p-[3px]",
          disabled && "opacity-60",
          className,
        )}
      >
        {options.map((option, index) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              title={option.title}
              disabled={disabled}
              aria-disabled={option.disabled || undefined}
              aria-label={option.ariaLabel}
              {...tabProps(index, active)}
              role={tabs ? "tab" : undefined}
              aria-selected={tabs ? active : undefined}
              aria-pressed={tabs ? undefined : active}
              onClick={() => {
                if (!option.disabled) onChange(option.value);
              }}
              className={cn(
                "relative flex h-full items-center justify-center whitespace-nowrap rounded-[5px] border border-transparent px-[11px] text-[12px] font-medium leading-[13px] tracking-[-0.24px] transition-[background-color,border-color,color,box-shadow,opacity] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed",
                active
                  ? cn(THUMB_CLASS, "text-drive-text")
                  : "text-drive-text-muted hover:text-drive-text",
                option.disabled && "cursor-not-allowed opacity-40 hover:opacity-40",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    );
  }

  const activeIndex =
    value === null
      ? 0
      : Math.max(
          options.findIndex((option) => option.value === value),
          0,
        );
  const totalHorizontalOffset = 8 + Math.max(options.length - 1, 0) * 4;

  return (
    <div
      ref={trackRef}
      className={cn(
        SEGMENTED_TRACK_CLASS,
        fullWidth ? "grid" : "inline-grid",
        disabled && "opacity-60",
        className,
      )}
      style={{
        gridTemplateColumns: fitLabels
          ? `repeat(${options.length}, auto)`
          : `repeat(${options.length}, minmax(0, 1fr))`,
      }}
      role={tabs ? "tablist" : "group"}
      aria-label={ariaLabel}
    >
      <span
        className={cn(
          "pointer-events-none absolute bottom-1 left-1 top-1 z-0 rounded-[3px] transition-[transform,opacity,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          THUMB_CLASS,
          value === null && "opacity-0",
        )}
        style={
          fitLabels && thumbBox
            ? { width: thumbBox.width, transform: `translateX(${thumbBox.left - 4}px)` }
            : {
                width: `calc((100% - ${totalHorizontalOffset}px) / ${options.length})`,
                transform: `translateX(calc(${activeIndex * 100}% + ${activeIndex * 4}px))`,
              }
        }
      />

      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          title={option.title}
          {...tabProps(index, option.value === value)}
          className={cn(
            "relative z-10 flex h-7 items-center justify-center gap-1.5 rounded-[3px] px-3 text-[13px] font-medium leading-[14px] tracking-[-0.26px] transition-colors duration-300 min-w-[72px] [&_svg]:size-3",
            fitLabels && "whitespace-nowrap",
            option.value === value
              ? "text-drive-text"
              : "text-drive-text-nav hover:text-drive-text",
            (disabled || option.disabled) && "cursor-not-allowed",
            option.disabled && "opacity-40",
          )}
          onClick={() => {
            if (!option.disabled) onChange(option.value);
          }}
          disabled={disabled}
          aria-disabled={option.disabled || undefined}
          aria-label={option.ariaLabel}
          role={tabs ? "tab" : undefined}
          aria-selected={tabs ? option.value === value : undefined}
          aria-pressed={tabs ? undefined : option.value === value}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            {option.label}
          </span>
        </button>
      ))}
    </div>
  );
}

export default SegmentedControl;
