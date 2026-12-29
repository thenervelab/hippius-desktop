/**
 * Whether a dialog other than the search palette, or a menu, is open: a
 * Radix dialog (the file viewer, Share, Rename and the rest), any other
 * modal marked `aria-modal`, or an open menu (a row's three dots, the
 * right-click menu, New). A shortcut pressed over one of them would open its
 * own surface behind it and take the keys from it. The palette marks itself
 * with `data-search-palette`, so it never counts against itself.
 */
const OPEN_MODAL_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[aria-modal="true"]:not([data-search-palette])',
  // A closed Radix menu is unmounted, so any menu in the page is open.
  '[role="menu"]',
].join(", ");

export function isOtherModalOpen(root: Pick<Document, "querySelector">): boolean {
  return root.querySelector(OPEN_MODAL_SELECTOR) !== null;
}
