import React, { ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import * as Icons from "@/components/ui/icons";

interface InfoTooltipProps {
  children?: ReactNode;
  className?: string;
  iconSize?: number | string;
  iconColor?: string;
  showInfo?: boolean;
  tooltipContent?: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  disabled?: boolean;
  /** Makes the trigger reachable by keyboard; focus opens the tooltip. */
  tabIndex?: number;
}

const CustomTooltip2: React.FC<InfoTooltipProps> = ({
  children,
  className = "",
  iconSize = 4,
  iconColor = "text-grey-50",
  tooltipContent,
  showInfo,
  side = undefined,
  disabled = false,
  tabIndex,
}) => {
  if (disabled) {
    return (
      <div className={`inline-block ${className}`}>
        {children}
        {showInfo && (
          <Icons.QuestionCircle
            className={`size-${iconSize} ${iconColor} cursor-pointer`}
          />
        )}
      </div>
    );
  }

  return (
    <Tooltip.Provider>
      <Tooltip.Root delayDuration={200}>
        <Tooltip.Trigger asChild>
          <div className={`inline-block ${className}`} tabIndex={tabIndex}>
            {children}
            {showInfo && (
              <Icons.QuestionCircle
                className={`size-${iconSize} ${iconColor} cursor-pointer`}
              />
            )}
          </div>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side={side}
            className="
              z-chart-tooltip max-w-[16.25rem] w-max whitespace-normal break-words
              rounded-lg border border-drive-border bg-drive-surface px-3 py-2
              text-body-04 text-drive-text-account shadow-popover
              transition-opacity duration-200
              data-[state=closed]:opacity-0 data-[state=open]:opacity-100
              dark:border-drive-border-strong dark:bg-drive-raised
            "
            sideOffset={4}
          >
            {tooltipContent}
            <Tooltip.Arrow className="fill-drive-surface dark:fill-drive-raised" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
};

export default CustomTooltip2;
