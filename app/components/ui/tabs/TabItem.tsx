import React from "react";
import { THUMB_CLASS } from "@/components/ui/SegmentedControl";
import { cn } from "@/lib/utils";
import { middleTruncate } from "@/lib/utils/middleTruncate";
import * as Tooltip from "@radix-ui/react-tooltip";

export interface TabItemProps {
  label: string;
  /** Value for `data-tab-label`. Falls back to `label`. */
  dataLabel?: string;
  icon?: React.ReactNode;
  isActive: boolean;
  onClick: () => void;
  width?: string;
  /** Fixed height Tailwind class (e.g. `h-[36px]`). Ignored when `paddingY` is set. */
  height?: string;
  /** Horizontal padding Tailwind class. Defaults to `px-3`. */
  paddingX?: string;
  /** Vertical padding Tailwind class (e.g. `py-[3px]`). When set, overrides `height`. */
  paddingY?: string;
  /** Tailwind classes used for the label's typography. Defaults to the standard 13px Geist Medium style. */
  textClassName?: string;
  isJustifyStart?: boolean;
  showTooltip?: boolean;
  iconOnly?: boolean;
  tabItemClassName?: string;
  /**
   * ARIA and keyboard wiring for an accessible tab list (`TabList` with an
   * `idBase`): the tab's id, role, selection, the panel it controls, its
   * place in the tab order and its key handler.
   */
  tabAttributes?: Pick<
    React.HTMLAttributes<HTMLDivElement>,
    "id" | "role" | "aria-selected" | "aria-controls" | "tabIndex" | "onKeyDown"
  >;
}

const TabItem = React.forwardRef<HTMLDivElement, TabItemProps>(function TabItem({
  label,
  dataLabel,
  icon,
  isActive,
  onClick,
  width = "min-w-[148px]",
  height = "h-[36px]",
  paddingX = "px-3",
  paddingY,
  textClassName = "font-medium text-[13px] tracking-[-0.26px] leading-[1.1]",
  isJustifyStart = false,
  showTooltip = true,
  iconOnly = false,
  tabItemClassName,
  tabAttributes,
}, ref) {
  const TAB_MAX_CHARS = 24;
  const displayLabel = middleTruncate(label, TAB_MAX_CHARS);
  const isTruncated = displayLabel !== label;

  const content = (
    <div
      ref={ref}
      {...tabAttributes}
      data-tab-label={dataLabel ?? label}
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-[5px] border border-transparent transition-colors duration-200",
        paddingX,
        paddingY ? paddingY : height,
        iconOnly ? "w-[2.5rem]" : width,
        isActive
          ? cn("cursor-pointer text-drive-text", THUMB_CLASS)
          : "cursor-pointer text-drive-text-nav hover:text-drive-text",
        tabItemClassName,
      )}
      onClick={onClick}
    >
      <div
        className={cn(
          "flex items-center gap-[6px] text-current",
          !iconOnly && isJustifyStart && "justify-start w-full",
        )}
      >
        {icon ? (
          <span
            className={cn(
              "flex shrink-0 items-center justify-center text-current",
            )}
          >
            {icon}
          </span>
        ) : null}
        {!iconOnly && (
          <span className={cn(textClassName, "whitespace-nowrap")}>
            {displayLabel}
          </span>
        )}
      </div>
    </div>
  );

  if (iconOnly) {
    return (
      <Tooltip.Provider delayDuration={200}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>{content}</Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              side="right"
              align="center"
              sideOffset={6}
              className="z-[9999] max-w-[18.75rem] rounded-lg border border-drive-border bg-drive-overlay px-3 py-1.5 text-xs font-medium text-drive-text shadow-overlay break-all animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
            >
              {label}
              <Tooltip.Arrow className="fill-drive-overlay" width={10} height={5} />
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
    );
  }

  if (!showTooltip || !isTruncated) return content;

  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{content}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="bottom"
            align="center"
            sideOffset={6}
            className="z-[9999] max-w-[18.75rem] rounded-lg border border-drive-border bg-drive-overlay px-3 py-1.5 text-xs font-medium text-drive-text shadow-overlay break-all animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
          >
            {label}
            <Tooltip.Arrow className="fill-drive-overlay" width={10} height={5} />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
});

export default TabItem;
