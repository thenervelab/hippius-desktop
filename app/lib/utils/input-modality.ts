/**
 * Which kind of input the user last used — pointer or keyboard.
 *
 * Exists because `:focus-visible` cannot answer one question the app needs:
 * whether focus that was moved PROGRAMMATICALLY should be drawn.
 *
 * Chrome treats a scripted `.focus()` on a non-text element as keyboard-ish
 * and matches `:focus-visible` on it, then carries that state along the next
 * scripted move. A menu is exactly that chain: opening it focuses the panel,
 * closing it hands focus back to the trigger, and the trigger inherits a
 * keyboard focus ring from a gesture that was entirely mouse. The ring is
 * correct after Escape and wrong after a click, and only the modality tells
 * the two apart.
 *
 * One listener pair for the whole app rather than a hook per consumer: there
 * is one pointer and one keyboard, the answer is the same everywhere, and a
 * menu-heavy table would otherwise install a pair per row. They are attached
 * for the life of the document, so there is nothing to tear down.
 *
 * Capture phase, because a component that stops an event on its way up must
 * not be able to hide the gesture from this.
 */

/** Null until the user has touched anything: the app just opened. */
let last: "pointer" | "keyboard" | null = null;

if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    () => {
      last = "pointer";
    },
    true,
  );
  document.addEventListener(
    "keydown",
    () => {
      last = "keyboard";
    },
    true,
  );
}

/**
 * True when the most recent interaction was a pointer.
 *
 * Read it at the moment focus is about to move, not earlier — the whole point
 * is that it changes between a menu opening and the same menu closing.
 */
export function lastInputWasPointer(): boolean {
  return last === "pointer";
}

/**
 * True when the most recent interaction was a key. Not the opposite of
 * `lastInputWasPointer`: before the first interaction both are false, so
 * focus moved by itself then (the app opening on a page) is nobody's and
 * should draw no ring.
 */
export function lastInputWasKeyboard(): boolean {
  return last === "keyboard";
}
