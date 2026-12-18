"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { swallowDoubleClickTail, useOpensOnOneClick } from "@/lib/utils/doubleClickTail";
import { focusReturnTarget, returnFocus } from "@/lib/utils/focus-return";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void | Promise<void>;
  isLoading?: boolean;
  variant?: "danger" | "warning" | "info";
  /** The confirm button is shown but cannot fire `onConfirm`. */
  confirmDisabled?: boolean;
}

/** The app's small confirm card. */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  confirmText = "Confirm",
  cancelText = "Cancel",
  onConfirm,
  variant = "warning",
  isLoading = false,
  confirmDisabled = false,
}) => {
  const [confirming, setConfirming] = useState(false);
  const busy = isLoading || confirming;
  const cancelRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  // What opened the confirm, to give the focus back to on close.
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const openedAt = useRef(0);
  useOpensOnOneClick(open);
  useLayoutEffect(() => {
    if (open) openedAt.current = performance.now();
  }, [open]);

  const handleConfirm = async () => {
    if (confirmDisabled) return;
    setConfirming(true);
    try {
      await onConfirm();
    } finally {
      setConfirming(false);
      onOpenChange(false);
    }
  };

  // The confirm's answer: solid red for a hazard, the accent for the rest.
  const confirmVariant = variant === "danger" ? "destructiveSolid" : "primary";

  // Drive's confirm card: the question with a close button, the consequence
  // in grey under it, Cancel beside the answer. Escape, the close button and
  // a click on the page behind all cancel; none of them while busy. Cancel
  // takes focus when it opens, so a stray Return keeps what was about to be
  // changed. It sits at the FramedDialog's layers (60 / 61): confirms are
  // asked from inside other dialogs and the file viewer.
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onOpenChange(false);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-drive-backdrop backdrop-blur-drive" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[61] w-[calc(100vw-32px)] max-w-[440px] -translate-x-1/2 -translate-y-1/2 focus:outline-none"
          // The second half of the double click that asked is not an answer.
          onPointerDownOutside={(event) => {
            if (performance.now() - openedAt.current < 400) event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            returnFocusTo.current = focusReturnTarget();
            event.preventDefault();
            cancelRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            swallowDoubleClickTail();
            returnFocus(returnFocusTo.current, event);
          }}
        >
          <div className="w-full rounded-panel border border-drive-border bg-drive-overlay p-3 shadow-overlay">
            <div className="flex items-start gap-4">
              <Dialog.Title className="min-w-0 flex-1 break-words text-[18px] font-medium leading-[22px] tracking-[-0.36px] text-drive-text">
                {title}
              </Dialog.Title>
              <Dialog.Close
                aria-label="Close"
                disabled={busy}
                className="-my-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-drive-text transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:opacity-50"
              >
                <X className="size-5" strokeWidth={1.5} />
              </Dialog.Close>
            </div>
            {/* A div: a description may hold a block of its own. */}
            <Dialog.Description asChild>
              <div className="mt-3 text-body-03 text-drive-text-muted">
                {description}
              </div>
            </Dialog.Description>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <Button
                ref={cancelRef}
                type="button"
                variant="secondary"
                size="xs"
                className="max-sm:flex-1"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                {cancelText}
              </Button>
              <Button
                type="button"
                variant={confirmVariant}
                size="xs"
                className="max-sm:flex-1"
                onClick={handleConfirm}
                loading={busy}
                disabled={busy || confirmDisabled}
              >
                {confirmText}
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default ConfirmDialog;
