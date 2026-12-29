import { isSharedDriveLabel } from "@/app/lib/shared-drives/sharedDriveLabel";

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

/**
 * The drive a search row is in, by name: the folder it is synced to here,
 * else its label. A shared drive's label is a wire id, never a name, so one
 * not synced here reads "Shared drive". Null for a row with no drive.
 */
export function searchRowDriveName(
  label: string | null | undefined,
  syncedFolderName: string | null | undefined,
): string | null {
  const synced = syncedFolderName?.trim();
  if (synced && !isSharedDriveLabel(synced)) return synced;
  const own = label?.trim();
  if (!own) return null;
  return isSharedDriveLabel(own) ? "Shared drive" : own;
}

/**
 * Where a search row lives, as its second line: "My Drive / Work / 2026",
 * the drive then its folders (the file's own name is the first line).
 * `actualFileName` is the drive-relative path on these rows.
 */
export function searchRowLocation(
  file: { actualFileName?: string; name: string },
  driveName: string | null,
): string | null {
  if (!driveName) return null;
  const path = (file.actualFileName || file.name).replace(/^\/+|\/+$/g, "");
  const folders = path.split("/").slice(0, -1).filter(Boolean);
  return [driveName, ...folders].join(" / ");
}
