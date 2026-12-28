"use client";

import React, { type ReactNode, useEffect, useId, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { swallowDoubleClickTail, useOpensOnOneClick } from "@/lib/utils/doubleClickTail";
import { focusReturnTarget, returnFocus } from "@/lib/utils/focus-return";
import { BackgroundContainer } from "@/components/ui/BackgroundContainer";
import { Decoration } from "@/components/ui/icons";

/**
 * Width tokens, one per dialog purpose (the same four as Drive web): the
 * content box width paired with the shell cap, which are coupled because the
 * frame adds padding around the content. A `size` sets both, so `maxWidth`
 * and a width in `contentClassName` are unnecessary.
 *
 * - `sm` short questions, `md` forms, `lg` pickers and lists, `xl` tabbed settings.
 */
export const FRAMED_DIALOG_SIZES = {
  sm: { content: "sm:w-[405px]", shell: "max-w-[480px]" },
  md: { content: "sm:w-[441px]", shell: "max-w-[560px]" },
  lg: { content: "sm:w-[520px]", shell: "max-w-[600px]" },
  xl: { content: "sm:w-[640px]", shell: "max-w-[720px]" },
} as const;

export type FramedDialogSize = keyof typeof FRAMED_DIALOG_SIZES;

export interface FramedDialogProps {
  open: boolean;
  onClose: () => void;
  /** A node, not a string, so a heading can carry a muted lead line. */
  title: ReactNode;
  /** The badge above a centered title. Not drawn by the `leading` header. */
  icon?: ReactNode;
  /**
   * `centered` (default): icon badge and a large centered title, the
   * decision-dialog look. `leading`: a compact left-aligned title with an
   * optional `subtitle` beside the close button, for dialogs that are mostly
   * lists and forms (the Share dialog).
   */
  headerLayout?: "centered" | "leading";
  /**
   * Drive web's name for `headerLayout`: `center` is `centered`, `start` is
   * `leading`. `headerLayout` wins when both are given.
   */
  header?: "center" | "start";
  /**
   * Width token (see `FRAMED_DIALOG_SIZES`). When given, `maxWidth` is
   * ignored.
   */
  size?: FramedDialogSize;
  /**
   * Let the BODY do the scrolling instead of the dialog: the card becomes a
   * flex column, so a body pane marked `min-h-0 flex-auto` absorbs the
   * height squeeze and scrolls on its own while the header stays put.
   */
  fitBody?: boolean;
  /** Radix focus override for dialogs with their own first focus. */
  onOpenAutoFocus?: React.ComponentPropsWithoutRef<
    typeof Dialog.Content
  >["onOpenAutoFocus"];
  /** One muted line under a `leading` title. */
  subtitle?: ReactNode;
  /** A thumbnail or icon left of a `leading` title (the Insights sheet's capture). */
  leadingVisual?: ReactNode;
  children: ReactNode;
  contentClassName?: string;
  cardClassName?: string;
  titleClassName?: string;
  maxWidth?: string;
  borderClassName?: string;
  iconBgClassName?: string;
  /**
   * Optional content rendered above the icon (e.g. a multi-step
   * indicator). Sits inside the scrollable area, below the close
   * button row.
   */
  stepIndicator?: ReactNode;
  /**
   * When true the dialog becomes a blocking gate: the close (X) button
   * is hidden and Escape / click-outside no longer dismiss it. Used by
   * flows the user must complete (e.g. the post-login recovery gate).
   * `onClose` is never called while this is set.
   */
  preventClose?: boolean;
  /**
   * The id(s) of the text that describes the dialog, for
   * `aria-describedby`. Left out, the whole body describes it, so a screen
   * reader hears more than the title when the dialog opens.
   */
  describedBy?: string;
  /**
   * Escape, when it should do something other than close: a step inside the
   * dialog uses it to go back a step. Call `preventDefault()` on the event
   * to keep the dialog open. Ignored while `preventClose` is set.
   */
  onEscapeKeyDown?: (_event: KeyboardEvent) => void;
}

export function FramedDialog({
  open,
  onClose,
  title,
  icon,
  children,
  contentClassName,
  cardClassName,
  titleClassName,
  maxWidth: maxWidthProp = "max-w-[560px]",
  borderClassName,
  iconBgClassName = "bg-[#3167dd]",
  stepIndicator,
  preventClose = false,
  headerLayout: headerLayoutProp,
  header,
  size,
  fitBody = false,
  onOpenAutoFocus,
  subtitle,
  leadingVisual,
  describedBy,
  onEscapeKeyDown,
}: FramedDialogProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  // What opened the dialog, to give the focus back to on close.
  const returnFocusTo = useRef<HTMLElement | null>(null);
  useOpensOnOneClick(open);
  const token = size ? FRAMED_DIALOG_SIZES[size] : null;
  const maxWidth = token?.shell ?? maxWidthProp;
  const headerLayout =
    headerLayoutProp ?? (header === "start" ? "leading" : "centered");

  useEffect(() => {
    if (!open) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const el = contentRef.current;
      if (!el) return;
      el.style.height = `${vv.height}px`;
      el.style.top = `${vv.offsetTop}px`;
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [open]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !preventClose) onClose();
      }}
    >
      <Dialog.Portal>
        {/* Backdrop */}
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-white/70 backdrop-blur-[5.75px] dark:bg-black-850/40 dark:backdrop-blur-[11.5px]" />

        {/* Full-screen positioner — click outside closes unless this is a
            blocking gate (`preventClose`). The Escape / pointer-outside
            handlers are also suppressed so Radix's own dismissal can't
            fire either. */}
        <Dialog.Content
          ref={contentRef}
          aria-describedby={describedBy ?? bodyId}
          className="fixed top-0 left-0 right-0 h-screen z-[61] flex items-center justify-center p-3 sm:p-6"
          onClick={preventClose ? undefined : onClose}
          onEscapeKeyDown={preventClose ? (e) => e.preventDefault() : onEscapeKeyDown}
          onOpenAutoFocus={(event) => {
            returnFocusTo.current = focusReturnTarget();
            onOpenAutoFocus?.(event);
          }}
          onCloseAutoFocus={(event) => {
            swallowDoubleClickTail();
            returnFocus(returnFocusTo.current, event);
          }}
          onPointerDownOutside={
            preventClose ? (e) => e.preventDefault() : undefined
          }
          onInteractOutside={
            preventClose ? (e) => e.preventDefault() : undefined
          }
        >
          <BackgroundContainer
            className={cn("w-full", maxWidth)}
            fillClassName="fill-[#f9f9f9] dark:fill-[#262626]"
            hippoIconClassName="fill-[#989898] dark:fill-[#5e5e5e]"
            borderClassName={borderClassName}
            contentClassName="flex justify-center"
            shellClassName={cn("w-full min-w-0", maxWidth)}
            cardClassName={cn(
              "w-full min-w-0 max-w-full gap-0 p-0",
              cardClassName,
            )}
            stopClickPropagation
            addDotWithBlurryEffect
            isDialog
          >
            {/* Card wrapper — relative so close button anchors to the card corner */}
            <div className="relative w-full">
              {/* Optional step indicator — anchored to card top-left */}
              {stepIndicator && (
                <div className="absolute left-4 top-4 z-20 sm:left-5">
                  {stepIndicator}
                </div>
              )}

              {/* Close button — anchored to card top-right, outside scroll
                  area. Omitted for blocking gates (`preventClose`). */}
              {!preventClose && (
                <Dialog.Close asChild>
                  <button
                    aria-label="Close"
                    className="absolute right-4 top-4 z-20 text-[#0a0a0a] hover:text-[#737373] dark:text-white dark:hover:text-[#a3a3a3] transition-colors"
                  >
                    <X className="size-5" />
                  </button>
                </Dialog.Close>
              )}

              {/* Scrollable inner area */}
              <div
                className={cn(
                  "mx-auto w-full max-h-[85vh] overflow-y-auto px-4 pb-5 pt-4",
                  "sm:max-h-[calc(100vh-200px)] sm:px-5",
                  fitBody && "flex flex-col",
                  token?.content,
                  contentClassName,
                )}
              >
                {headerLayout === "leading" ? (
                  // Compact header: title and subtitle on the left, clear of
                  // the close button in the top-right corner.
                  <div
                    className={cn(
                      "mb-4 min-w-0 pr-8",
                      preventClose && "pr-0",
                      leadingVisual && "flex items-center gap-3",
                    )}
                  >
                    {leadingVisual}
                    <div className="min-w-0 flex-1">
                      <Dialog.Title
                        className={cn(
                          "min-w-0 truncate text-left text-lg font-semibold leading-7 text-[#0a0a0a] dark:text-white",
                          titleClassName,
                        )}
                      >
                        {title}
                      </Dialog.Title>
                      {subtitle ? (
                        <div className="mt-0.5 min-w-0 text-left text-[13px] leading-5 text-grey-50 dark:text-grey-dark-600">
                          {subtitle}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Icon badge sits on top of the shared Decoration grid.
                        Decoration handles both modes (radial white-fade in
                        light, Gaussian-blurred ellipse mask in dark), so we
                        don't need separate WebGL / CSS-grid backgrounds and
                        every dialog (stake, unstake, confirm, withdraw,
                        settings…) gets the same hippius-web-style grid. */}
                    <div className="relative mx-auto mb-3 flex size-12 shrink-0 items-center justify-center sm:size-14">
                      <Decoration
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 size-full"
                      />
                      <div
                        className={cn(
                          "relative flex size-8 items-center justify-center rounded-lg",
                          iconBgClassName,
                        )}
                      >
                        {icon}
                      </div>
                    </div>

                    {/* Title */}
                    <Dialog.Title
                      className={cn(
                        "mb-2 text-center text-[22px] font-semibold leading-tight text-[#0a0a0a] dark:text-white",
                        "sm:text-[28px] sm:leading-9",
                        titleClassName,
                      )}
                    >
                      {title}
                    </Dialog.Title>
                  </>
                )}

                {/* Body */}
                <div
                  id={bodyId}
                  className={fitBody ? "flex min-h-0 flex-auto flex-col" : undefined}
                >
                  {children}
                </div>
              </div>
            </div>
          </BackgroundContainer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default FramedDialog;
