"use client";

/** The page's `<main>`, which the skip link moves focus to. */
export const MAIN_CONTENT_ID = "main-content";

/**
 * "Skip to content", the first stop for Tab on every signed-in page, as on
 * Drive web. Hidden until it has keyboard focus; it moves focus past the
 * sidebar and the top bar to the page itself. A click handler rather than
 * the link's own jump: a `#main-content` in the URL would stay there and
 * confuse the router.
 */
export default function SkipToContent() {
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(MAIN_CONTENT_ID)?.focus();
      }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[300] focus:rounded-lg focus:bg-drive-raised focus:px-3 focus:py-2 focus:text-body-03 focus:text-drive-text focus:shadow-popover focus:outline-none focus:ring-2 focus:ring-drive-accent"
    >
      Skip to content
    </a>
  );
}
