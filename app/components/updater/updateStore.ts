import { atom, createStore } from "jotai";

/**
 * The update dialog opens from the app, from Settings and from a notification
 * alike, so whether it is open lives in a store of its own.
 */
export const updateStore = createStore();

export const updateDialogOpenAtom = atom(false);

/** Set once the check at startup has finished, whatever it found. */
export const updateCheckCompleteAtom = atom(false);

export function openUpdateDialog() {
  updateStore.set(updateDialogOpenAtom, true);
}

export function closeUpdateDialog() {
  updateStore.set(updateDialogOpenAtom, false);
}
