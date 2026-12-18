"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

import { focusFirstField } from "@/components/ui/FloatingPanel";
import { swallowDoubleClickTail, useOpensOnOneClick } from "@/lib/utils/doubleClickTail";
import { focusReturnTarget, returnFocus } from "@/lib/utils/focus-return";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Card widths, one per purpose. The design has two: 440 for a plain dialog
 * (`md`) and 378 for one with the header band (`panel`). The wider two are
 * for pickers and settings it has no frame for.
 */
export const DIALOG_WIDTHS = {
  /** The default: a question or a form, Figma's plain dialog. */
  md: "sm:max-w-[440px]",
  /**
   * Figma's header band card (Rename, New folder, Move to, Share link): a
   * small task with a field or a list and its buttons.
   */
  panel: "sm:max-w-[378px]",
  /** Pickers and lists. */
  lg: "sm:max-w-[520px]",
  /** Tabbed settings. */
  xl: "sm:max-w-[640px]",
} as const;

export type DialogSize = keyof typeof DIALOG_WIDTHS;

/** Backdrop and card classes of each `layer` (the --z-* scale). */
const LAYER_CLASSES = {
  dialog: { backdrop: "z-backdrop", card: "z-dialog" },
  gate: { backdrop: "z-raised", card: "z-raised-above" },
  top: { backdrop: "z-raised-top", card: "z-raised-top" },
} as const;

/** The grey line under a heading, which does not end in one stray word. */
const LEAD = "text-body-03 text-drive-text-muted [text-wrap-style:pretty]";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** The 18px heading at the top of the card. */
  title: ReactNode;
  /**
   * `start` (the default): the heading on the left with a close button.
   * `center`: an icon tile over a centred heading, a rule under them and no
   * close button (Figma's Subscribe dialog); Escape and the footer's Cancel
   * still close it.
   * `band`: Figma's header band (Top up, Change plan): a 16px heading and a
   * close button in a strip ruled off from the body, 12px around the body.
   */
  header?: "start" | "center" | "band";
  /** The icon in the `center` header's tile. */
  icon?: ReactNode;
  /** A line under the title, also the dialog's accessible description. */
  subtitle?: ReactNode;
  /**
   * A small muted line above the title, in the `start` and `center`
   * headers: where a dialog with steps says which one this is ("Step 1 of
   * 2"), so it reads before the title, not inside the form.
   */
  eyebrow?: ReactNode;
  /**
   * The body's opening text, for a dialog that is one message and its
   * buttons. It is the accessible description, like `subtitle`; pass one or
   * the other.
   */
  description?: ReactNode;
  /**
   * The accessible description, read out but not drawn (the item's name in
   * Share link). For a dialog with no visible `subtitle` or `description`.
   */
  srDescription?: string;
  children?: ReactNode;
  /** The buttons under the body, right-aligned (Cancel, then the answer). */
  footer?: ReactNode;
  size?: DialogSize;
  /** Extra classes for the card. */
  className?: string;
  /** Extra classes for the body. */
  bodyClassName?: string;
  onOpenAutoFocus?: ComponentPropsWithoutRef<typeof RadixDialog.Content>["onOpenAutoFocus"];
  /** Call `preventDefault()` to take a step back instead of closing. */
  onEscapeKeyDown?: ComponentPropsWithoutRef<typeof RadixDialog.Content>["onEscapeKeyDown"];
  /**
   * Opened from a panel on the dialog layer (the Insights panel): the
   * backdrop moves up to that layer too, after the panel, so it dims the
   * panel as well as the page.
   */
  raised?: boolean;
  /**
   * The layer the dialog and its backdrop sit on. `dialog` (the default) is
   * the modal layer; `gate` is FramedDialog and ConfirmDialog's (60/61), for
   * the sign-in and recovery dialogs, so whichever of them opened last is in
   * front; `top` is `z-raised-top`, above FramedDialog and
   * ConfirmDialog (60/61), for a dialog that can be opened from outside the
   * page while another is already open (Share link, from the Finder). It
   * stays under the file viewer, sheets, selects, toasts and tooltips. A
   * ConfirmDialog opened from a `top` dialog would sit under it, so give that
   * dialog a layer prop too before adding one.
   */
  layer?: keyof typeof LAYER_CLASSES;
  /**
   * Where the focus goes back to on close, when the dialog opens later than
   * the click that asked for it (after the unlock dialog, say), so the
   * focus at its opening says nothing about what opened it. Read at open
   * otherwise (`focus-return.ts`).
   */
  focusReturn?: HTMLElement | null;
}

/**
 * The centred, modal dialog: a working card over a dimmed page for a task
 * that needs the whole screen's attention (a choice between several answers,
 * a form that must be finished or dropped). A yes or no question is
 * `ConfirmDialog`. Small tasks (New folder, Rename, Move, Share link) are
 * this dialog too, with the `band` header and the `panel` width.
 * `FloatingPanel` is only for a card that sits beside the page while you
 * keep working (file details, a support conversation).
 */
export default function Dialog({
  open,
  onClose,
  title,
  header = "start",
  icon,
  subtitle,
  eyebrow,
  description,
  srDescription,
  children,
  footer,
  size = "md",
  className,
  bodyClassName,
  onOpenAutoFocus,
  onEscapeKeyDown,
  raised = false,
  layer = "dialog",
  focusReturn,
}: DialogProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // What opened the dialog, to give the focus back to on close.
  const returnFocusTo = useRef<HTMLElement | null>(null);
  useOpensOnOneClick(open);

  // iOS moves the layout viewport when the keyboard opens; sizing the layer
  // to the visual viewport keeps the card above the keyboard and centred.
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const el = contentRef.current;
      if (!el) return;
      el.style.height = `${viewport.height}px`;
      el.style.top = `${viewport.offsetTop}px`;
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [open]);

  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          className={cn(
            "fixed inset-0 bg-drive-backdrop backdrop-blur-drive",
            layer === "dialog" && raised ? "z-dialog" : LAYER_CLASSES[layer].backdrop,
          )}
        />
        <RadixDialog.Content
          ref={contentRef}
          data-app-dialog=""
          className={cn(
            "fixed left-0 right-0 top-0 flex h-[100dvh] flex-col p-4 focus:outline-none sm:p-6",
            LAYER_CLASSES[layer].card,
          )}
          onClick={onClose}
          onOpenAutoFocus={(event) => {
            returnFocusTo.current = focusReturn ?? focusReturnTarget();
            onOpenAutoFocus?.(event);
            if (!event.defaultPrevented) focusFirstField(event, bodyRef.current);
          }}
          onCloseAutoFocus={(event) => {
            swallowDoubleClickTail();
            returnFocus(returnFocusTo.current, event);
          }}
          onEscapeKeyDown={onEscapeKeyDown}
          {...(subtitle || description || srDescription ? {} : { "aria-describedby": undefined })}
        >
          <div
            className={cn(
              "relative m-auto flex max-h-full w-full min-w-0 flex-col overflow-hidden rounded-panel border border-drive-border bg-drive-overlay shadow-overlay",
              DIALOG_WIDTHS[size],
              className,
            )}
            data-testid="dialog-card"
            onClick={(event) => event.stopPropagation()}
          >
            {srDescription && !subtitle && !description ? (
              <RadixDialog.Description className="sr-only">{srDescription}</RadixDialog.Description>
            ) : null}
            {header === "center" ? (
              <div className="flex shrink-0 flex-col items-center gap-3 border-b border-drive-border px-3 pb-3 pt-6 text-center shadow-bevel">
                {icon ? (
                  <span
                    aria-hidden
                    className="flex size-[34px] items-center justify-center rounded-lg border border-drive-border bg-drive-raised text-drive-accent shadow-button [&>svg]:size-[18px]"
                  >
                    {icon}
                  </span>
                ) : null}
                <div className="flex min-w-0 flex-col items-center gap-1">
                  {eyebrow ? <p className="min-w-0 text-body-04 text-drive-text-muted">{eyebrow}</p> : null}
                  <RadixDialog.Title className="min-w-0 break-words text-[18px] font-medium leading-[22px] tracking-[-0.36px] text-drive-text">
                    {title}
                  </RadixDialog.Title>
                  {subtitle ? (
                    <RadixDialog.Description asChild>
                      <div className={cn("min-w-0", LEAD)}>{subtitle}</div>
                    </RadixDialog.Description>
                  ) : null}
                </div>
              </div>
            ) : header === "band" ? (
              <div className="flex shrink-0 items-center gap-4 border-b border-drive-border px-[15px] py-[11px] shadow-inset-bevel">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <RadixDialog.Title className="min-w-0 truncate text-body-02 text-drive-text">
                    {title}
                  </RadixDialog.Title>
                  {subtitle ? (
                    <RadixDialog.Description asChild>
                      <div className={cn("min-w-0", LEAD)}>{subtitle}</div>
                    </RadixDialog.Description>
                  ) : null}
                </div>
                <RadixDialog.Close
                  aria-label="Close"
                  className="-m-1 flex size-7 shrink-0 items-center justify-center rounded-md text-drive-text transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
                >
                  <X className="size-5" strokeWidth={1.5} />
                </RadixDialog.Close>
              </div>
            ) : (
              // Figma's dialog card: 12px in from every edge, 24px between the
              // heading, the body and the buttons, no rule under the heading.
              <div className="flex shrink-0 items-start gap-4 px-3 pt-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  {eyebrow ? <p className="min-w-0 text-body-04 text-drive-text-muted">{eyebrow}</p> : null}
                  <RadixDialog.Title className="min-w-0 break-words text-[18px] font-medium leading-[22px] tracking-[-0.36px] text-drive-text">
                    {title}
                  </RadixDialog.Title>
                  {subtitle ? (
                    <RadixDialog.Description asChild>
                      <div className={cn("min-w-0", LEAD)}>{subtitle}</div>
                    </RadixDialog.Description>
                  ) : null}
                </div>
                <RadixDialog.Close
                  aria-label="Close"
                  className="-my-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-drive-text transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
                >
                  <X className="size-5" strokeWidth={1.5} />
                </RadixDialog.Close>
              </div>
            )}
            <div
              ref={bodyRef}
              className={cn(
                "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3",
                // A message reads as one block with its heading; a form stands off it.
                header === "start" && !description ? "pt-6" : "pt-3",
                footer && header !== "band" ? "pb-6" : "pb-3",
                // The design measures from the card's outside: its line is one of the 12.
                header === "band" && "gap-3 px-[11px]",
                header === "band" && !footer && "pb-[11px]",
                bodyClassName,
              )}
            >
              {description ? (
                <RadixDialog.Description asChild>
                  <div className={LEAD}>{description}</div>
                </RadixDialog.Description>
              ) : null}
              {children}
            </div>
            {footer ? (
              <div
                className={cn(
                  "flex shrink-0 flex-wrap items-center justify-end gap-2.5 px-3 pb-3",
                  header === "band" && "px-[11px] pb-[11px]",
                )}
              >
                {footer}
              </div>
            ) : null}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
