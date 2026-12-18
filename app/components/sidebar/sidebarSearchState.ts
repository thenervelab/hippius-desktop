/**
 * Pure view-state resolver for the sidebar search palette.
 *
 * The palette draws from two data sources — the account-wide cloud search
 * (`useGlobalFileSearch`, the HCFS `/search_files` endpoint) once the user
 * types, and the "last uploads" list (`useRecentUploads`) shown while the
 * query is empty — each
 * with its own loading and empty states. Centralising the branching here
 * keeps `SidebarSearchModal` declarative (it maps one enum to one rendered
 * block) and lets the precedence rules be unit-tested without mounting React.
 */
export type SidebarSearchView =
  | "recent-loading" // empty query, recent uploads loading with nothing cached
  | "recent" // empty query, show the recent-uploads list
  | "recent-empty" // empty query, recent uploads settled but empty
  | "recent-failed" // empty query, the recent uploads could not be read
  | "query-too-short" // something typed, but below the server's minimum
  | "skeleton" // active query, fetching, no results yet
  | "results" // active query, has results to show
  | "search-failed" // active query, the search could not be run
  | "no-results"; // active query, settled with zero matches

export interface SidebarSearchViewInput {
  /** True when the trimmed query is non-empty. */
  hasQuery: boolean;
  /**
   * True when the query is non-empty but below the server's minimum term
   * length, so no search was issued for it. Optional so a caller with no
   * minimum keeps the old behaviour.
   */
  queryTooShort?: boolean;
  /** True while the search IPC is in flight for the current query. */
  isFetching: boolean;
  /** True when the search for the current query could not be run. */
  searchFailed?: boolean;
  /** Number of search results currently available. */
  resultCount: number;
  /** True while the recent-uploads query is loading with nothing cached. */
  recentLoading: boolean;
  /** True when the recent uploads could not be read. */
  recentFailed?: boolean;
  /** Number of recent-upload entries currently available. */
  recentCount: number;
}

/**
 * Resolve which block the palette should render.
 *
 * Precedence mirrors the old dropdown: already-available rows win over a
 * loading state (so a background refetch never blanks the list), and the
 * "empty" message only appears once the relevant query has settled.
 */
export function getSidebarSearchView(
  input: SidebarSearchViewInput,
): SidebarSearchView {
  const {
    hasQuery,
    queryTooShort = false,
    isFetching,
    searchFailed = false,
    resultCount,
    recentLoading,
    recentFailed = false,
    recentCount,
  } = input;

  if (!hasQuery) {
    if (recentCount > 0) return "recent";
    if (recentLoading) return "recent-loading";
    if (recentFailed) return "recent-failed";
    return "recent-empty";
  }

  // Ahead of every search signal: nothing was asked, so zero results is not
  // "no matches" and a leftover in-flight flag is not "loading".
  if (queryTooShort) return "query-too-short";

  if (resultCount > 0) return "results";
  if (isFetching) return "skeleton";
  if (searchFailed) return "search-failed";
  return "no-results";
}
