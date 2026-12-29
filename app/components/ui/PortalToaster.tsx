"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Toaster, type ToasterProps } from "sonner";

import { cn } from "@/lib/utils";

/**
 * The design's toast: a dark pill at the bottom centre, white text, the
 * action ("Undo") in light blue, never wider than the screen less 16px a side.
 *
 * Every class is scoped to `data-styled=true`, so a `toast.custom(...)` sent
 * with `unstyled: true` keeps its own card instead of landing inside a pill.
 * The action and cancel buttons need `!`: Sonner styles them with selectors
 * stronger than one class.
 */
const TOAST_CLASS_NAMES: NonNullable<ToasterProps["toastOptions"]>["classNames"] = {
  toast: [
    "font-sans",
    // Content width, centred. `!`: on phones Sonner stretches every toast
    // to the full row with a rule as strong as these.
    "data-[styled=true]:!left-0 data-[styled=true]:!right-0 data-[styled=true]:!mx-auto",
    "data-[styled=true]:!w-fit data-[styled=true]:max-w-full",
    // `!` on the look too: Sonner adds its stylesheet to the page after ours,
    // with rules just as strong, so without it the pill came out white, with
    // a white description on it.
    "data-[styled=true]:!gap-3 data-[styled=true]:!rounded-panel data-[styled=true]:!px-4 data-[styled=true]:!py-3",
    "data-[styled=true]:!border data-[styled=true]:!border-drive-toast-border",
    "data-[styled=true]:!bg-drive-toast data-[styled=true]:!text-drive-toast-text data-[styled=true]:!shadow-overlay",
  ].join(" "),
  // The pill stays the same. A success icon is the text's white, as the
  // design draws "Moved to Trash"; a problem shows in its icon's colour.
  error: "[&_[data-icon]]:text-[#fc7d73]",
  warning: "[&_[data-icon]]:text-drive-warning",
  // `!` on the size too: Sonner sets 13px with a stronger selector.
  title: "!text-body-03 text-drive-toast-text",
  description: "text-body-04 !text-white/60",
  icon: "!m-0",
  content: "min-w-0",
  actionButton:
    "!ml-1 !h-auto !shrink-0 !bg-transparent !p-0 !text-[14px] !font-medium !leading-5 !text-drive-toast-action hover:!underline",
  cancelButton:
    "!h-auto !shrink-0 !bg-transparent !p-0 !text-[14px] !font-medium !leading-5 !text-white/60 hover:!text-white",
  closeButton:
    "!border-drive-toast-border !bg-drive-toast !text-drive-toast-text",
};

/** 16px in from the window's edges. */
const TOASTER_OFFSET = 16;

/** The pill's widest: the toaster column, at most the content column (the
 *  window less the sidebar, `--app-content-left`) less 32px. */
const TOASTER_STYLE = {
  "--width": "min(560px, calc(100vw - var(--app-content-left, 0px) - 32px))",
} as CSSProperties;

/**
 * The app's one toaster, with the design's toast built in.
 *
 * Rendered through a portal straight onto document.body, so it escapes any
 * ancestor stacking context and sits above the dialogs (Sonner's own layer
 * is above the whole z-index scale). Mounted once, in `FullAppShell`: every
 * Sonner `toast()` in the main window lands here.
 */
export function PortalToaster(props: ToasterProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;

  return createPortal(
    <Toaster
      position="bottom-center"
      theme="system"
      gap={8}
      offset={TOASTER_OFFSET}
      mobileOffset={TOASTER_OFFSET}
      {...props}
      // On phones Sonner pins the column 16px from the left at 100% width,
      // which runs 16px past the right edge; inset it on both sides instead.
      className={cn("[@media(max-width:600px)]:!w-auto", props.className)}
      style={{ ...TOASTER_STYLE, ...props.style }}
      toastOptions={{
        ...props.toastOptions,
        classNames: { ...TOAST_CLASS_NAMES, ...props.toastOptions?.classNames },
      }}
    />,
    document.body,
  );
}
