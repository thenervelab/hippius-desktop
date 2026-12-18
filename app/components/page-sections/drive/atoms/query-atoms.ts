import { atom } from "jotai";

/**
 * Why the blocking dialog is open. Drive actions are refused for storage;
 * VM creation is the one action still refused for credits, so it keeps its
 * own reason and its own copy.
 */
export type InsufficientCreditsReason =
  "file-upload" | "folder-upload" | "folder-sync" | "sharing" | "vm-creation";
export const insufficientCreditsDialogOpenAtom = atom<
  InsufficientCreditsReason | false
>(false);
