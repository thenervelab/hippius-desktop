"use client";

import { forwardRef, useEffect, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";

import NewMenu from "@/components/new-menu/NewMenu";
import { cn } from "@/app/lib/utils";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import { isOtherModalOpen } from "./isOtherModalOpen";
import { RAIL_LABEL, RAIL_LABELS, RAIL_TILE } from "./RailTile";

/** Whether the keys go to a text field, so the shortcut leaves them alone. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/**
 * The primary action's look, shared by the button and the rail's tile. The
 * focus ring is drawn inside: the sidebar clips at the button's top edge, so
 * a ring outside it loses its top. White, since the accent is the fill.
 */
const PRIMARY =
  "border border-drive-accent bg-drive-accent text-drive-on-accent hover:opacity-90 data-[state=open]:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drive-on-accent";

/**
 * The sidebar's "+ New": the app's one primary action, in the accent colour
 * (a 40px pill with a 12px radius, the chevron in a 20px box of its own). It
 * opens the full menu (Create, Upload, Capture). On the collapsed rail it is
 * a tile of the rail's size with the plus over the word, in the same colour.
 *
 * Cmd N (Ctrl N on Windows and Linux) opens the menu from anywhere this
 * button is on screen, so not in Settings, whose sidebar has no New. It
 * leaves the keys alone while a text field has focus or another dialog is
 * open.
 */
const SidebarNewButton: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "n") return;
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (isTyping(event.target) || isOtherModalOpen(document)) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <NewMenu variant="full" open={open} onOpenChange={setOpen}>
      <NewButtonTrigger collapsed={collapsed} />
    </NewMenu>
  );
};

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
      title={isMacPlatform() ? "New (\u2318N)" : "New (Ctrl+N)"}
      aria-keyshortcuts={isMacPlatform() ? "Meta+N" : "Control+N"}
      className={cn(RAIL_TILE, PRIMARY, className)}
      {...props}
    >
      <Plus aria-hidden className="size-[18px] shrink-0" strokeWidth={2} />
      <span className={RAIL_LABEL}>{RAIL_LABELS.new}</span>
    </button>
  ) : (
    <button
      ref={ref}
      type="button"
      title={isMacPlatform() ? "New (\u2318N)" : "New (Ctrl+N)"}
      aria-keyshortcuts={isMacPlatform() ? "Meta+N" : "Control+N"}
      className={cn(
        "flex h-10 w-full items-center justify-between rounded-xl p-[10px] text-left text-[16px] font-medium leading-5 tracking-[-0.32px] transition-opacity",
        PRIMARY,
        className,
      )}
      {...props}
    >
      <span className="flex items-center gap-[7px]">
        <span aria-hidden className="w-2 text-center">+</span>
        New
      </span>
      <span
        aria-hidden
        className="flex size-5 items-center justify-center rounded-md bg-white/20"
      >
        <ChevronDown className="size-3" strokeWidth={2.5} />
      </span>
    </button>
  ),
);
NewButtonTrigger.displayName = "NewButtonTrigger";

export default SidebarNewButton;
