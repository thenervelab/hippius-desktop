"use client";

import React, { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { CardButton, Graphsheet, Icons } from ".";
import { Button } from "@/components/ui/button";
import { focusReturnTarget, returnFocus } from "@/lib/utils/focus-return";
import DialogContainer from "./DialogContainer";
import { CloseCircle, HippiusLogo } from "./icons";

/* ------------------------------------------------------------------ */
/*  Unified ConfirmDialog                                              */
/*                                                                     */
/*  Two visual modes controlled by `mode`:                             */
/*    "alert"   – compact AlertDialog with icon + text (default)       */
/*    "branded" – full branded dialog with Graphsheet header           */
/* ------------------------------------------------------------------ */

interface BaseProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  onConfirm: () => void | Promise<void>;
  isLoading?: boolean;
}

interface AlertModeProps extends BaseProps {
  mode?: "alert";
  onOpenChange: (open: boolean) => void;
  variant?: "danger" | "warning" | "info";
  /**
   * When true the confirm button is shown but cannot fire `onConfirm`.
   * Alert mode only — `BrandedDialog` renders a `CardButton` that does not
   * read it, so declaring it on the shared base let a branded caller pass it
   * and silently get a live confirm button.
   */
  confirmDisabled?: boolean;
  /** Not used in alert mode */
  icon?: never;
  iconBgColor?: never;
  onBack?: never;
  onCancel?: never;
  brandedVariant?: never;
}

interface BrandedModeProps extends BaseProps {
  mode: "branded";
  /** Called when dialog should close (cancel / close button / back) */
  onCancel: () => void;
  /** Optional back button handler (mobile). Defaults to onCancel. */
  onBack?: () => void;
  /** Custom icon rendered inside the header badge */
  icon?: React.ReactNode;
  /** Background color class for the icon badge. Default: "bg-primary-50" */
  iconBgColor?: string;
  /** Branded sub-variant for default icon/color when no custom icon given */
  brandedVariant?: "create" | "delete" | "close";
  /** Not used in branded mode */
  onOpenChange?: never;
  variant?: never;
  confirmDisabled?: never;
}

export type ConfirmDialogProps = AlertModeProps | BrandedModeProps;

export const ConfirmDialog: React.FC<ConfirmDialogProps> = (props) => {
  const mode = props.mode ?? "alert";

  if (mode === "branded") {
    return <BrandedDialog {...(props as BrandedModeProps)} />;
  }

  return <AlertModeDialog {...(props as AlertModeProps)} />;
};

/* ------------------------------------------------------------------ */
/*  Alert mode (compact, AlertDialog-based)                            */
/* ------------------------------------------------------------------ */

const AlertModeDialog: React.FC<AlertModeProps> = ({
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
          onOpenAutoFocus={(event) => {
            returnFocusTo.current = focusReturnTarget();
            event.preventDefault();
            cancelRef.current?.focus();
          }}
          onCloseAutoFocus={(event) => returnFocus(returnFocusTo.current, event)}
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
                variant="plain"
                size="compact"
                className="max-sm:flex-1"
                onClick={() => onOpenChange(false)}
                disabled={busy}
              >
                {cancelText}
              </Button>
              <Button
                type="button"
                variant={confirmVariant}
                size="compact"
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

/* ------------------------------------------------------------------ */
/*  Branded mode (Graphsheet header, DialogContainer)                   */
/* ------------------------------------------------------------------ */

const BrandedDialog: React.FC<BrandedModeProps> = ({
  open,
  title,
  description,
  confirmText = "Confirm",
  cancelText = "Go Back",
  onConfirm,
  onCancel,
  onBack,
  icon,
  iconBgColor,
  brandedVariant,
  isLoading = false,
}) => {
  const handleBack = onBack ?? onCancel;

  // Resolve icon and bg color
  const isDelete = brandedVariant === "delete";
  const resolvedBgColor =
    iconBgColor ?? (isDelete ? "bg-error-50" : "bg-primary-50");

  let resolvedIcon = icon;
  if (!resolvedIcon) {
    if (brandedVariant === "delete") {
      resolvedIcon = <Icons.Trash className="size-6 text-grey-100" />;
    } else if (brandedVariant === "close") {
      resolvedIcon = <CloseCircle className="size-6 text-white" />;
    } else if (brandedVariant === "create") {
      resolvedIcon = <HippiusLogo className="size-8 text-grey-100 rounded-lg" />;
    } else {
      resolvedIcon = <Icons.Trash className="size-6 text-grey-100" />;
    }
  }

  const accentBarColor = isDelete ? "bg-error-50" : "bg-primary-50";
  const confirmVariant = isDelete ? "error" : "primary";

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContainer
        className="md:inset-0 md:m-auto md:w-[90vw] md:max-w-[26.75rem] h-fit"
      >
        <Dialog.Title className="sr-only">{title}</Dialog.Title>

        {/* Top accent bar (mobile only) */}
        <div className={cn("h-4 md:hidden block", accentBarColor)} />

        <div className="px-4">
          {/* Desktop Header */}
          <div className="text-2xl font-medium text-grey-10 hidden md:flex flex-col items-center justify-center pb-2 pt-4 gap-4">
            <div className="size-14 flex justify-center items-center relative">
              <Graphsheet
                majorCell={{
                  lineColor: [31, 80, 189, 1.0],
                  lineWidth: 2,
                  cellDim: 200,
                }}
                minorCell={{
                  lineColor: [49, 103, 211, 1.0],
                  lineWidth: 1,
                  cellDim: 20,
                }}
                className="absolute w-full h-full duration-500 opacity-30 z-0"
              />
              <div className="bg-white-cloud-gradient-sm absolute w-full h-full z-10" />
              <div
                className={cn(
                  "h-8 w-8 rounded-lg flex items-center justify-center z-20",
                  resolvedBgColor
                )}
              >
                {resolvedIcon}
              </div>
            </div>
            <span className="text-center text-2xl text-grey-10 font-medium">
              {title}
            </span>
          </div>

          {/* Mobile Header */}
          <div className="flex py-4 items-center justify-between text-grey-10 relative w-full md:hidden">
            <button onClick={handleBack} className="mr-2">
              <ArrowLeft className="size-6 text-grey-10" />
            </button>
            <div className="text-lg font-medium relative">
              <span className="capitalize">{title}</span>
            </div>
            <button onClick={onCancel}>
              <Icons.CloseCircle className="size-6 relative" />
            </button>
          </div>

          {/* Message */}
          <div className="font-medium text-base text-grey-50 max-w-[20rem] flex mx-auto w-full text-center mb-4">
            {description}
          </div>

          {/* Buttons */}
          <div className="flex flex-col gap-4 mb-4">
            <CardButton
              className="text-base w-full"
              variant={confirmVariant}
              onClick={onConfirm}
              disabled={isLoading}
              loading={isLoading}
            >
              {isLoading ? "Processing..." : confirmText}
            </CardButton>

            <CardButton
              variant="secondary"
              className="bg-grey-100 border border-grey-80 text-grey-10 w-full text-lg font-medium h-12 hover:bg-grey-80 transition"
              onClick={handleBack}
              disabled={isLoading}
            >
              {cancelText}
            </CardButton>
          </div>
        </div>
      </DialogContainer>
    </Dialog.Root>
  );
};

export default ConfirmDialog;
