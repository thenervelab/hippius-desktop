/**
 * For a dialog's `onOpenAutoFocus`: start on the first control in the card
 * (the close button, or the first button of one that has none), not in the
 * first field, which is where `ui/Dialog` starts by default.
 *
 * For dialogs that ask for a password or a recovery phrase and can open on
 * their own: what is being typed elsewhere must not land in the field.
 */
export function focusFirstControl(event: Event): void {
  const card = event.currentTarget as HTMLElement | null;
  const control = card?.querySelector<HTMLElement>(
    "button:not([disabled]), input:not([type=hidden]):not([disabled]), textarea:not([disabled])",
  );
  if (!control) return;
  event.preventDefault();
  control.focus({ preventScroll: true });
}
