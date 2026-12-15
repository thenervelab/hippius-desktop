"use client";

import { forwardRef } from "react";
import { ChevronDown, Plus } from "lucide-react";

import NewMenu from "@/components/new-menu/NewMenu";
import { cn } from "@/app/lib/utils";

/**
 * The sidebar's "+ New" (Figma: a 12px pill, text at 70%, a 20px chevron).
 * It opens the full menu (Create, Upload, Capture); the top bar's is the
 * compact one. On the collapsed rail it is the plus alone.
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
>(({ collapsed, className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={collapsed ? "New" : undefined}
    className={cn(
      "flex w-full items-center rounded-xl bg-white/60 p-[10px] text-left text-[16px] font-medium leading-[22px] tracking-[-0.32px] text-drive-text transition-colors",
      "hover:bg-white/80 data-[state=open]:bg-white/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-drive-border-strong",
      "dark:bg-white/10 dark:hover:bg-white/15 dark:data-[state=open]:bg-white/15",
      collapsed ? "justify-center" : "justify-between",
      className,
    )}
    {...props}
  >
    {collapsed ? (
      <Plus aria-hidden className="size-[18px]" strokeWidth={1.5} />
    ) : (
      <>
        <span className="flex items-center gap-1.5 opacity-70">
          <Plus aria-hidden className="size-4" strokeWidth={1.5} />
          New
        </span>
        <ChevronDown aria-hidden className="size-5 opacity-70" strokeWidth={1.5} />
      </>
    )}
  </button>
));
NewButtonTrigger.displayName = "NewButtonTrigger";

export default SidebarNewButton;
