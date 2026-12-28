import { inputFieldCompactShellClassName } from "@/components/ui/input";

/*
 * The look the dialog-style selects (`Select`, `SelectOptions`) share: the
 * 40px design field as the trigger, and the item menu's surface for the list.
 */

export const SELECT_TRIGGER_CLASS = `${inputFieldCompactShellClassName} group min-w-0 justify-between text-left text-body-03 outline-none data-[placeholder]:text-drive-text-subtle disabled:cursor-not-allowed disabled:opacity-60`;

export const SELECT_TRIGGER_INVALID_CLASS =
  "border-drive-danger focus-within:border-drive-danger";

/** `minimal`: the field without its bevel and focus ring. */
export const SELECT_TRIGGER_MINIMAL_CLASS = "shadow-none focus-within:shadow-none";

export const SELECT_CONTENT_CLASS =
  "overflow-hidden rounded-xl border border-drive-border bg-drive-overlay text-drive-text-menu shadow-overlay data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 motion-reduce:animate-none";

export const SELECT_SCROLL_BUTTON_CLASS =
  "flex h-8 items-center justify-center bg-drive-overlay text-drive-icon";

export const SELECT_ITEM_CLASS =
  "flex w-full min-w-0 cursor-pointer select-none items-center rounded-lg text-drive-text-menu outline-none transition-colors data-[highlighted]:bg-drive-method-hover data-[state=checked]:bg-drive-method-hover data-[state=checked]:text-drive-text data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50";

/** The loading and "no options" rows. */
export const SELECT_NOTE_CLASS =
  "flex w-full items-center justify-center px-3 py-4 text-body-03 text-drive-text-muted outline-none";
