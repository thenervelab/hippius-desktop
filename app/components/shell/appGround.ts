/**
 * The colour the app stands on, before any page is drawn: the main panel's
 * own (`MainColumn`). The loading screens, the window behind an empty page
 * and the first frame of the splash all take it, so going from one to the
 * next never changes the colour behind, in light or dark.
 */
export const APP_GROUND_CLASS = "bg-grey-light-200 dark:bg-black-900";

/** The same colour as text, for what paints itself with `currentColor`. */
export const APP_GROUND_TEXT_CLASS = "text-grey-light-200 dark:text-black-900";
