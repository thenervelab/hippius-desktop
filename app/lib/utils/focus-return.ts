/**
 * Where the keyboard focus goes back to when a dialog closes.
 *
 * Radix sends it back to the dialog's own `Dialog.Trigger`. Our dialogs are
 * opened from state instead (a button's click, a menu item), so they have no
 * trigger and the focus fell to the top of the page. A dialog reads the
 * place it was opened from as it opens, and puts the focus back there as it
 * closes.
 */

/**
 * The control a dialog opening now was opened from. A menu item is about to
 * disappear with its menu, so it stands for the button that opened the menu
 * (Radix points that button at the open menu with `aria-controls`), through
 * any submenus.
 */
export function focusReturnTarget(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  let target: HTMLElement = active;
  for (let depth = 0; depth < 4; depth += 1) {
    const menu: HTMLElement | null = target.closest<HTMLElement>('[role="menu"]');
    if (!menu?.id) break;
    const opener: HTMLElement | null = document.querySelector<HTMLElement>(
      `[aria-controls="${CSS.escape(menu.id)}"]`,
    );
    if (!opener) break;
    target = opener;
  }
  return target;
}

/**
 * For a dialog's `onCloseAutoFocus`: focus `target` if it is still on the
 * page. Otherwise Radix does what it does by default.
 *
 * Radix runs this a tick after the dialog's content is gone, so focus is on
 * the page body unless the page has already put it somewhere on purpose
 * (the large-delete banner moves it to Restore when its confirmation is
 * refused). That choice is kept: sending focus back to the opener there
 * would undo it.
 */
export function returnFocus(target: HTMLElement | null, event: Event): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && active.isConnected) {
    event.preventDefault();
    return;
  }
  if (!target?.isConnected) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
}

/**
 * For a menu's `onCloseAutoFocus`: an item that opened a dialog has given the
 * focus away. Taking it back as the menu fades makes the dialog fetch it
 * again, with everything in its field selected: typing a new name then
 * replaced the extension too.
 */
export function leaveFocusInDialog(event: Event): boolean {
  const inDialog = Boolean(document.activeElement?.closest('[role="dialog"], [role="alertdialog"]'));
  if (inDialog) event.preventDefault();
  return inDialog;
}
