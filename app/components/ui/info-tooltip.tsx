"use client";

import { type ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { cn } from "@/app/lib/utils";

interface InfoTooltipProps {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  learnMoreUrl?: string;
  ariaLabel?: string;
  align?: "start" | "center" | "end";
}

/**
 * Shared information tooltip for page and section headings.
 *
 * Documentation links open through Tauri instead of navigating the app webview,
 * keeping users on their current desktop route.
 */
const InfoTooltip = ({
  children,
  className,
  contentClassName,
  learnMoreUrl,
  ariaLabel = "More information",
  align = "center",
}: InfoTooltipProps) => (
  <Tooltip.Provider delayDuration={300}>
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-full border border-drive-border bg-drive-surface text-drive-text-account transition-colors hover:bg-drive-method-hover hover:text-drive-text dark:border-drive-border-strong",
            className,
          )}
        >
          <Info className="size-3.5" />
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="bottom"
          align={align}
          sideOffset={8}
          avoidCollisions
          collisionPadding={8}
          className={cn(
            "z-[9999] max-w-[260px] rounded-lg border border-drive-border bg-drive-surface px-3 py-2 text-body-04 text-drive-text-account shadow-popover dark:border-drive-border-strong dark:bg-drive-raised",
            contentClassName,
          )}
        >
          {children}
          {learnMoreUrl && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => void openUrl(learnMoreUrl)}
                className="font-medium text-drive-accent-link underline underline-offset-2"
              >
                Learn More
              </button>
            </>
          )}
          <Tooltip.Arrow className="fill-drive-surface dark:fill-drive-raised" />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  </Tooltip.Provider>
);

export default InfoTooltip;
