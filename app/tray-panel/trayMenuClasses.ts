import { cn } from "@/lib/utils";

/**
 * The menus the popover opens (the header's ⋮ menu and the capture tiles'
 * menus), drawn with the Drive tokens. The capture window's own menus keep
 * the shared classes in `CaptureButtons`, so these are local to the popover.
 */
export const CONTENT_CLASSES = cn(
  "min-w-[15rem] max-w-[calc(100vw-2rem)] rounded-xl p-1.5",
  "border border-drive-border bg-drive-overlay shadow-popover",
);
export const ITEM_CLASSES = cn(
  "flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 outline-none",
  "font-geist text-[14px] font-medium tracking-[-0.28px]",
  "text-drive-text-menu hover:bg-drive-nav-active focus:bg-drive-nav-active",
);
export const SEPARATOR_CLASSES = "my-1 h-px bg-drive-border";
/** A line of explanation inside a menu: wraps within the menu's width. */
export const NOTE_CLASSES = cn(
  "max-w-[17rem] whitespace-normal px-1.5 pb-1 pt-0.5",
  "font-geist text-[12px] leading-[16px] tracking-normal text-drive-text-muted",
);
