/**
 * Whether a dialog other than the search palette is open: a Radix dialog (the
 * file viewer, Share, Rename and the rest) or any other modal marked
 * `aria-modal`. The palette marks itself with `data-search-palette`, so it
 * never counts against itself.
 */
const OPEN_MODAL_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[aria-modal="true"]:not([data-search-palette])',
].join(", ");

export function isOtherModalOpen(root: Pick<Document, "querySelector">): boolean {
  return root.querySelector(OPEN_MODAL_SELECTOR) !== null;
}
