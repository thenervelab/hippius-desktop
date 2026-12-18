"use client";

import { forwardRef } from "react";
import { ChevronDown, Plus } from "lucide-react";

import NewMenu from "@/components/new-menu/NewMenu";
import { cn } from "@/app/lib/utils";
import { RAIL_GLASS, RAIL_LABEL, RAIL_LABELS, RAIL_TILE } from "./RailTile";

/**
 * The sidebar's "+ New" (Figma: a 40px pill with a 12px radius, the words at
 * 70%, and the chevron in a 20px box of its own).
 * It opens the full menu (Create, Upload, Capture); the top bar's is the
 * compact one. On the collapsed rail it is a glass tile with the plus over
 * the word, like every other item there.
 */
const SidebarNewButton: React.FC<{ collapsed: boolean }> = ({ collapsed }) => (
  <NewMenu variant="full">
    <NewButtonTrigger collapsed={collapsed} />
  </NewMenu>
);

// forwardRef and prop spreading so Radix's `Trigger asChild` can hand this
// button its ref, aria state and handlers.
const NewButtonTrigger = forwardRef<
  HTMLButtonElement,
  { collapsed: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ collapsed, className, ...props }, ref) =>
  collapsed ? (
    <button
      ref={ref}
      type="button"
      aria-label={RAIL_LABELS.new}
      className={cn(RAIL_TILE, RAIL_GLASS, "text-drive-text", className)}
      {...props}
    >
      <Plus aria-hidden className="size-[18px] shrink-0" strokeWidth={2} />
      <span className={cn(RAIL_LABEL, "opacity-70")}>{RAIL_LABELS.new}</span>
    </button>
  ) : (
    <button
      ref={ref}
      type="button"
      className={cn(
        "flex h-10 w-full items-center justify-between rounded-xl bg-white/60 p-[10px] text-left text-[16px] font-medium leading-5 tracking-[-0.32px] text-drive-text transition-colors",
        "hover:bg-white/80 data-[state=open]:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
        "dark:bg-white/10 dark:hover:bg-white/15 dark:data-[state=open]:bg-white/15",
        className,
      )}
      {...props}
    >
      <span className="flex items-center gap-[7px] opacity-70">
        <span aria-hidden className="w-2 text-center">+</span>
        New
      </span>
      <span
        aria-hidden
        className="flex size-5 items-center justify-center rounded-md bg-drive-text/[0.04] dark:bg-white/10"
      >
        <ChevronDown className="size-3 text-drive-text/70" strokeWidth={2.5} />
      </span>
    </button>
  ),
);
NewButtonTrigger.displayName = "NewButtonTrigger";

export default SidebarNewButton;
