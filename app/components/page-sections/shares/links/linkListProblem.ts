// What the Shared links page says when one of its two listings failed.

/** A listing's failure, and whether rows from an earlier read are still shown. */
export interface ListingState {
  failed: boolean;
  hasData: boolean;
}

export type LinkListProblem =
  | { kind: "none" }
  /** Some links are on screen: a line above them says what is missing. */
  | { kind: "partial"; message: string }
  /** Nothing to show, and that is not the same as having no links. */
  | { kind: "blank" };

export function linkListProblem(files: ListingState, folders: ListingState, rowCount: number): LinkListProblem {
  if (!files.failed && !folders.failed) return { kind: "none" };
  if (rowCount === 0) return { kind: "blank" };
  const missing = [
    files.failed && !files.hasData ? "File links" : null,
    folders.failed && !folders.hasData ? "Folder links" : null,
  ].filter(Boolean);
  // Both missing leaves no rows, which is `blank` above.
  return {
    kind: "partial",
    message:
      missing.length > 0
        ? `${missing[0]} couldn't load, so they're missing from this list.`
        : "Couldn't refresh the list. It may be out of date.",
  };
}
