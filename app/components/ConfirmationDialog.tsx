"use client";

import React from "react";

import { Button, type ButtonProps } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";

/**
 * Generic confirmation modal: the question with a close button, what it
 * means in grey under it, then Cancel beside the answer. It is the `Dialog`
 * card on the same layer as the older framed dialogs (60 / 61), so it can be
 * asked from inside another dialog.
 *
 * `onClose` runs for Escape, the close button and a click on the page
 * behind; `onBack` runs for the Cancel button. Both are the caller's to
 * guard while busy, as before.
 */
export interface ConfirmationDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  onBack: () => void;
  button: React.ReactNode;
  text: React.ReactNode;
  heading: string;
  disableButton?: boolean;
  disableBackButton?: boolean;
  /** @deprecated The card has no icon badge; callers still pass one. */
  icon?: React.ReactNode;
  /** @deprecated The card has no icon badge; callers still pass one. */
  iconBgColor?: string;
  /** @deprecated The card has no coloured frame. */
  borderClassName?: string;
  helperText?: React.ReactNode;
  /** Free-form content between the text and the buttons: a list of files to
   * delete, a "turn off its links" tick box. */
  children?: React.ReactNode;
  confirmVariant?: NonNullable<ButtonProps["variant"]>;
  /** @deprecated The answer has no trailing icon. */
  confirmIcon?: React.ReactNode;
  cancelLabel?: React.ReactNode;
  /** @deprecated Colours come from the button's variant. */
  confirmButtonClassName?: string;
  cancelButtonClassName?: string;
  /** @deprecated The card has one width. */
  contentClassName?: string;
  /** @deprecated The card has one width. */
  cardClassName?: string;
  /** @deprecated The card has one width. */
  maxWidth?: string;
}

const ConfirmationDialog: React.FC<ConfirmationDialogProps> = ({
  open,
  onClose,
  onConfirm,
  onBack,
  button,
  text,
  heading,
  disableButton = false,
  disableBackButton = false,
  helperText,
  children,
  confirmVariant = "primary",
  cancelLabel = "Cancel",
  cancelButtonClassName,
}) => {
  // The destructive answer is the solid red one, as in `ConfirmDialog`.
  const answerVariant =
    confirmVariant === "destructive" ? "destructiveSolid" : confirmVariant;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={heading}
      layer="gate"
      // Nothing is armed on opening: a stray Return or Space answers nothing.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement | null)?.focus();
      }}
      description={
        <>
          <p className="text-drive-text">{text}</p>
          {helperText ? <div className="mt-2">{helperText}</div> : null}
        </>
      }
      footer={
        <>
          <Button
            type="button"
            variant="plain"
            size="compact"
            className={cancelButtonClassName}
            onClick={onBack}
            disabled={disableBackButton}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={answerVariant}
            size="compact"
            onClick={onConfirm}
            disabled={disableButton}
          >
            {button}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
};

export default ConfirmationDialog;
