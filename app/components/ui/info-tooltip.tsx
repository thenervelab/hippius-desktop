"use client";

import { type ReactNode } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { openUrl } from "@tauri-apps/plugin-opener";

import InfoCircle from "@/components/ui/icons/InfoCircle";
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
 * Shared information tooltip for page and section headings, drawn as Drive
 * web's page info badge.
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
            "inline-flex size-6 shrink-0 items-center justify-center rounded-[4px] border border-drive-border bg-drive-muted text-drive-icon shadow-bevel-both outline-none transition-colors hover:bg-drive-method-hover hover:text-drive-text focus-visible:ring-2 focus-visible:ring-drive-accent",
            className,
          )}
        >
          <InfoCircle aria-hidden className="size-3.5 opacity-60" />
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
                Learn more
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
