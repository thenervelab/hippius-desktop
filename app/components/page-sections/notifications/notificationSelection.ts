/**
 * The list's selection, as Mail and other inboxes move it: one notification
 * at a time, by the arrow keys or by what takes its place when it goes.
 */

export type SelectionStep = "next" | "previous" | "first" | "last";

/** The key of a keyboard event as a step through the list, if it is one. */
export function stepForKey(key: string): SelectionStep | null {
  switch (key) {
    case "ArrowDown":
      return "next";
    case "ArrowUp":
      return "previous";
    case "Home":
      return "first";
    case "End":
      return "last";
    default:
      return null;
  }
}

/**
 * The notification a step lands on. From nothing, or from one the list does
 * not show (another tab or filter), any step starts at the top. At either end
 * the selection stays where it is.
 */
export function stepSelection(ids: readonly number[], current: number | null, step: SelectionStep): number | null {
  if (ids.length === 0) return null;
  if (step === "first") return ids[0];
  if (step === "last") return ids[ids.length - 1];
  const index = current === null ? -1 : ids.indexOf(current);
  if (index < 0) return ids[0];
  const next = step === "next" ? Math.min(index + 1, ids.length - 1) : Math.max(index - 1, 0);
  return ids[next];
}

/**
 * What is selected once the selected notification is gone (deleted): the one
 * that took its place in the list, or the one before it when it was the last,
 * or nothing when the list is empty.
 */
export function selectionAfterRemoval(ids: readonly number[], removedIndex: number): number | null {
  if (ids.length === 0) return null;
  return ids[Math.min(Math.max(removedIndex, 0), ids.length - 1)];
}

/** A key that deletes the selected notification: Delete, or Backspace (with or without Cmd), as in Mail. */
export function isDeleteKey(event: Pick<KeyboardEvent, "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey">): boolean {
  if (event.altKey || event.shiftKey) return false;
  if (event.key === "Delete") return !event.metaKey && !event.ctrlKey;
  return event.key === "Backspace";
}

/**
 * Below this width the panel shows one pane at a time: the list, or the
 * open notification with Back. Two panes would leave each too narrow to
 * read a title (a 900 px window with the sidebar open gives about 610 px).
 */
export const STACK_BELOW_PX = 680;
