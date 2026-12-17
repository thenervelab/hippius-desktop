/**
 * For a dialog's `onOpenAutoFocus`: start on the card itself, not in its first
 * field, which is where `ui/Dialog` starts by default.
 *
 * For dialogs that ask for a password or a recovery phrase and can open on
 * their own: what is being typed elsewhere must not land in the field, and a
 * Return must not press a button. No control shows a focus ring before a key is
 * pressed; Tab goes to the first one.
 */
export function focusDialogCard(event: Event): void {
  const card = event.currentTarget as HTMLElement | null;
  if (!card) return;
  event.preventDefault();
  card.focus({ preventScroll: true });
}
