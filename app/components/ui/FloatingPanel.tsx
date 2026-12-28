"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

import { focusReturnTarget, returnFocus } from "@/lib/utils/focus-return";
import { useMediaQuery } from "@/lib/hooks/useMediaQuery";
import { cn } from "@/lib/utils";

/**
 * Start in the body's first field (the name in Rename, the search in Move),
 * not on the Close button that comes first in the markup. With no field, the
 * card itself takes focus: Escape and Tab still work, and no focus ring
 * lands on Close before anyone has pressed a key.
 */
export function focusFirstField(event: Event, body: HTMLElement | null) {
  const field = body?.querySelector<HTMLElement>(
    "[autofocus], input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled])",
  );
  const target = field ?? (event.currentTarget as HTMLElement | null);
  if (!target) return;
  event.preventDefault();
  target.focus();
}

/** Tailwind's `sm`: at and above it the panel floats, below it it is a sheet. */
const FLOATING_MEDIA_QUERY = "(min-width: 640px)";

export interface FloatingPanelProps {
  open: boolean;
  onClose: () => void;
  /** The 16px heading in the panel's top bar ("Rename", "Move to"). */
  title: ReactNode;
  /** A line under the title for assistive tech; not drawn. */
  description?: string;
  children: ReactNode;
  /** Right-aligned actions under the body (Cancel, Save). */
  footer?: ReactNode;
  /** Extra classes for the card. */
  className?: string;
  /** Extra classes for the body. */
  bodyClassName?: string;
  /**
   * Radix Escape override, for a panel with a step inside it: call
   * `preventDefault()` to leave the step instead of closing.
   */
  onEscapeKeyDown?: ComponentPropsWithoutRef<
    typeof Dialog.Content
  >["onEscapeKeyDown"];
  /** Radix focus override, e.g. to select a name before its extension. */
  onOpenAutoFocus?: ComponentPropsWithoutRef<
    typeof Dialog.Content
  >["onOpenAutoFocus"];
}

/**
 * The card that sits at the bottom right beside the page while you keep
 * working: file details and a support conversation. A task that asks for
 * input or a confirmation (Rename, New folder, Move, Share link) is the
 * centred `Dialog` instead.
 *
 * On a laptop it floats 378px wide at the bottom right and is NOT modal: the
 * page stays usable behind it, clicking elsewhere leaves it open, and nothing
 * traps focus. Escape closes it and hands focus back to whatever had it
 * before, usually the row menu's button.
 *
 * Below `sm` there is no room to float, so it becomes a bottom sheet over a
 * dimmed page, modal like any sheet.
 */
export default function FloatingPanel({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
  bodyClassName,
  onEscapeKeyDown,
  onOpenAutoFocus,
}: FloatingPanelProps) {
  const floating = useMediaQuery(FLOATING_MEDIA_QUERY, true);

  // Radix returns focus to its Trigger, and this panel is opened from menus
  // and shortcuts rather than a Trigger, so it keeps its own note of where
  // focus was when it opened and goes back there on close. Noted in the
  // open-autofocus event, which fires before focus moves into the panel.
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      modal={!floating}
    >
      <Dialog.Portal>
        {floating ? null : (
          <Dialog.Overlay className="fixed inset-0 z-backdrop bg-drive-backdrop backdrop-blur-drive" />
        )}
        <Dialog.Content
          data-testid="floating-panel"
          // No description: say so, rather than point at one that is not there.
          {...(description ? {} : { "aria-describedby": undefined })}
          onOpenAutoFocus={(event) => {
            returnFocusTo.current = focusReturnTarget();
            onOpenAutoFocus?.(event);
            if (!event.defaultPrevented) focusFirstField(event, bodyRef.current);
          }}
          onCloseAutoFocus={(event) => returnFocus(returnFocusTo.current, event)}
          onEscapeKeyDown={onEscapeKeyDown}
          // Floating, the panel is a companion to the page: a click on the
          // page must not throw away what was typed in it.
          onInteractOutside={(event) => {
            if (floating) event.preventDefault();
          }}
          className={cn(
            "fixed z-dialog flex flex-col overflow-hidden border border-drive-border bg-drive-overlay shadow-overlay focus:outline-none",
            floating
              ? "bottom-5 right-5 max-h-[calc(100dvh-40px)] w-[378px] max-w-[calc(100vw-40px)] rounded-panel"
              : "inset-x-0 bottom-0 max-h-[85dvh] w-full rounded-t-panel border-b-0 pb-[env(safe-area-inset-bottom)]",
            className,
          )}
        >
          <div className="flex shrink-0 items-center gap-4 border-b border-drive-border px-4 py-3 shadow-inset-bevel">
            <Dialog.Title className="min-w-0 flex-1 truncate text-body-02 text-drive-text">
              {title}
            </Dialog.Title>
            <Dialog.Close
              aria-label="Close"
              className="-m-1 flex size-7 shrink-0 items-center justify-center rounded-md text-drive-text transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
            >
              <X className="size-5" strokeWidth={1.5} />
            </Dialog.Close>
          </div>
          {description ? (
            <Dialog.Description className="sr-only">
              {description}
            </Dialog.Description>
          ) : null}
          <div
            ref={bodyRef}
            className={cn(
              "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3",
              bodyClassName,
            )}
          >
            {children}
          </div>
          {footer ? (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 px-3 pb-3">
              {footer}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
