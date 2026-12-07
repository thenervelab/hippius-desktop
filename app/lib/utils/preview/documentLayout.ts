/**
 * Page geometry for the Word preview.
 *
 * The document renders inside a `sandbox=""` frame the app cannot measure or
 * script, so the host lays the frame out from the page sizes docx-preview
 * writes on each page (`section.docx` `width` / `min-height`, from the file's
 * page setup) instead: that is what fits pages to the window and drives the
 * page pager.
 *
 * A page whose content runs past its paper height (docx-preview only breaks
 * pages where Word recorded a break) makes the real document taller than this
 * estimate; the frame then scrolls the remainder itself, so nothing is cut off
 * and only the pager's position is approximate.
 */

/** US Letter at 96 dpi: docx-preview's own default when a file has no size. */
export const DEFAULT_PAGE_WIDTH_PX = 816;
export const DEFAULT_PAGE_HEIGHT_PX = 1056;

const PX_PER_UNIT: Record<string, number> = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
};

/** A CSS absolute length in px, or `null` for anything else. */
export function cssLengthToPx(value: string | null | undefined): number | null {
  const match = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px|pt|pc|in|cm|mm)\s*$/i.exec(value ?? "");
  if (!match) return null;
  const px = Number(match[1]) * (PX_PER_UNIT[match[2].toLowerCase()] ?? 0);
  return Number.isFinite(px) && px > 0 ? px : null;
}

export interface PageBox {
  width: number;
  height: number;
}

/** The paper size of each rendered page, in document order. */
export function readPageBoxes(pages: Iterable<HTMLElement>): PageBox[] {
  return Array.from(pages, (page) => ({
    width: cssLengthToPx(page.style.width) ?? DEFAULT_PAGE_WIDTH_PX,
    height: cssLengthToPx(page.style.minHeight) ?? DEFAULT_PAGE_HEIGHT_PX,
  }));
}

export interface DocumentLayout {
  /** Unscaled frame width: the widest page plus the frame's side padding. */
  frameWidth: number;
  /** Unscaled height of all pages, gaps and padding. */
  contentHeight: number;
  /** Unscaled top edge of each page inside the frame. */
  pageTops: number[];
}

/** Lays pages out the way the frame's own CSS does (`padding`, `gap`). */
export function layoutPages(
  pages: PageBox[],
  { padding, gap }: { padding: number; gap: number },
): DocumentLayout {
  const pageTops: number[] = [];
  let y = padding;
  pages.forEach((page, index) => {
    pageTops.push(y);
    y += page.height + (index < pages.length - 1 ? gap : 0);
  });
  const widest = pages.reduce((max, page) => Math.max(max, page.width), 0);
  return {
    frameWidth: Math.ceil((widest || DEFAULT_PAGE_WIDTH_PX) + padding * 2),
    contentHeight: Math.ceil(y + padding),
    pageTops,
  };
}

/**
 * Scale that fits `frameWidth` into `available` px. Never enlarges, and an
 * unmeasured container (0) keeps the natural size.
 */
export function fitScale(available: number, frameWidth: number): number {
  if (!(available > 0) || !(frameWidth > 0)) return 1;
  return Math.min(1, available / frameWidth);
}

/**
 * The page a reader is on: the last page whose top edge has passed a third of
 * the way down the viewport, or the last page once the scroller hits bottom.
 * `pageTops` are in the scroller's (scaled) coordinates.
 */
export function pageAtScroll(
  pageTops: number[],
  scrollTop: number,
  viewportHeight: number,
  scrollHeight: number,
): number {
  if (pageTops.length === 0) return 0;
  if (scrollHeight > viewportHeight && scrollTop + viewportHeight >= scrollHeight - 1) {
    return pageTops.length - 1;
  }
  const probe = scrollTop + viewportHeight / 3;
  let page = 0;
  pageTops.forEach((top, index) => {
    if (top <= probe) page = index;
  });
  return page;
}
