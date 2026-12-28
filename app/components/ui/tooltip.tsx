"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

import { cn } from "@/lib/utils";

const TooltipProvider = TooltipPrimitive.Provider;

const Tooltip = TooltipPrimitive.Root;

const TooltipTrigger = TooltipPrimitive.Trigger;

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 6, ...props }, ref) => (
  // In a portal on <body>, like every other popover in the app. Drawn in
  // place, the tooltip sat inside a `@container` card (Overview's charts),
  // and floating-ui (@floating-ui/utils 0.2.10) takes such a card for the
  // box a fixed element is placed in, which no current browser does: the
  // tooltip landed the card's distance from the window's corner above and
  // left of its bar. On <body> nothing between it and the window can move it.
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-float max-w-[260px] overflow-hidden rounded-lg border border-drive-border bg-drive-surface px-3 py-2 text-body-04 text-drive-text-account shadow-popover dark:border-drive-border-strong dark:bg-drive-raised animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        className,
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
