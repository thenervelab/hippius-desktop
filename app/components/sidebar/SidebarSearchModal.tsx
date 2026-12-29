"use client";

import {
  FC,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAtomValue } from "jotai";
import { createPortal } from "react-dom";
import cn from "@/app/lib/utils/cn";
import { Icons } from "@/components/ui";
import { Button } from "@/components/ui/button";
import SearchShortcutHint from "./SearchShortcutHint";
import Skeleton from "@/components/ui/skeleton";
import {
  NoEntriesIllustration,
  NoEntriesIllustrationDark,
} from "@/components/ui/icons";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useGlobalFileSearch } from "@/app/lib/hooks/useGlobalFileSearch";
import useRecentUploads from "@/app/lib/hooks/useRecentUploads";
import { useUnclearDrives } from "@/app/lib/hooks/useUnclearDrives";
import { unclearDriveName, withClearDrives } from "@/app/lib/drive/unclearDrive";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { isLoadError } from "@/app/lib/utils/errorUtils";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import { formatUploadedDate } from "@/app/lib/utils/formatUploadedDate";
import {
  isSearchTermTooShort,
  SEARCH_TERM_TOO_SHORT_HINT,
} from "@/app/lib/utils/searchTerm";
import { getSidebarSearchView, searchRowDriveName, searchRowLocation } from "./sidebarSearchState";

// The palette is a screen-centered overlay (ClickUp-style command bar)
// portalled to <body>, so the sidebar's `overflow-hidden` can't clip it and
// it floats above every page surface. The component is only mounted while
// the palette is open, so the recent-uploads fetch is lazy (it fires on
// first open, then react-query caches it alongside the home page's copy).
interface SidebarSearchModalProps {
  /** Close the palette (Esc, overlay click, or after selecting a file). */
  onClose: () => void;
  /** Owner account (ss58) used to scope the cloud `search_files` query. */
  accountId: string | null | undefined;
  /**
   * Open a file. Receives the file plus the list it was chosen from so the
   * preview dialog's prev/next navigation walks the same set the user saw
   * (recent uploads or search results).
   */
  onSelect: (file: FormattedUserFile, list: FormattedUserFile[]) => void;
  /**
   * Where focus goes on close when nothing in the page had it before the
   * palette opened (it was opened by a shortcut): the Search files field.
   */
  returnFocusTo?: RefObject<HTMLElement | null>;
}

/** "Last uploads" count shown on an empty query — matches the console's limit. */
const RECENT_LIMIT = 7;
const SKELETON_ROW_COUNT = 7;
const LIST_MAX_HEIGHT_PX = 420;

// Skeleton bar styling rhymes with `FilesTableSkeleton` / the old dropdown.
const SKELETON_BAR_CLASS =
  "rounded-full bg-drive-skeleton animate-pulse";

const SkeletonRow: FC<{ index: number }> = ({ index }) => (
  <div className="flex w-full items-center gap-3 px-4 py-2">
    <Skeleton
      variant="rectangle"
      width="20px"
      height="20px"
      className={cn(SKELETON_BAR_CLASS, "!rounded-[6px]")}
    />
    {/* Two stacked bars mirror the name + size-subtitle layout of a real row. */}
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <Skeleton
        height="0.8rem"
        width={`${50 + ((index * 7) % 35)}%`}
        className={SKELETON_BAR_CLASS}
      />
      <Skeleton height="0.7rem" width="32%" className={SKELETON_BAR_CLASS} />
    </div>
    <Skeleton height="0.75rem" width="52px" className={SKELETON_BAR_CLASS} />
  </div>
);

// Compact illustration + copy used for both empty states. The shared
// `NoEntriesFound` wraps itself in decorative cards that collapse badly in a
// narrow panel, so we render the same intent inline (mirrors the old
// dropdown's empty state, scaled up for the wider modal).
const EmptyState: FC<{ title: string; description: string }> = ({
  title,
  description,
}) => (
  <div className="flex items-center gap-3 px-4 py-6">
    <div className="shrink-0 overflow-hidden">
      <NoEntriesIllustration className="block dark:hidden size-14" />
      <NoEntriesIllustrationDark className="hidden dark:block size-14" />
    </div>
    <div className="flex-1 min-w-0">
      <h3 className="text-body-03 text-drive-text">
        {title}
      </h3>
      <p className="mt-[2px] text-body-04 text-drive-text-muted">
        {description}
      </p>
    </div>
  </div>
);

const SidebarSearchModal: FC<SidebarSearchModalProps> = ({
  onClose,
  accountId,
  onSelect,
  returnFocusTo,
}) => {
  const [value, setValue] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  // What had focus when the palette opened, read at first render: the
  // effect below runs after the field has already taken focus.
  const [openedFrom] = useState(() =>
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  );
  const listId = useId();
  const optionId = (index: number) => `${listId}-option-${index}`;
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const [activeIndex, setActiveIndex] = useState(0);
  // Mount → "shown" on the next frame drives the open transition.
  const [shown, setShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const trimmed = value.trim();
  const hasQuery = trimmed.length > 0;
  const queryTooShort = isSearchTermTooShort(value);

  const unclearDrives = useUnclearDrives();
  const { data: found, isFetching, isError, refetch } = useGlobalFileSearch({
    accountId,
    searchTerm: value,
    enabled: hasQuery && !queryTooShort,
  });
  const results = useMemo(() => withClearDrives(found, unclearDrives), [found, unclearDrives]);

  // "Last uploads" — account-wide recent uploads from the HCFS server's
  // /search_files endpoint (sorted newest-first server-side), the same source
  // the web console's "Last Uploads" uses. The slice is a belt-and-suspenders
  // cap; the server already limits to RECENT_LIMIT.
  const {
    data: recentData,
    isLoading: recentLoading,
    isError: recentIsError,
    error: recentError,
    refetch: refetchRecent,
  } = useRecentUploads(RECENT_LIMIT);
  const recentFiles = useMemo(
    () => withClearDrives((recentData ?? []).slice(0, RECENT_LIMIT), unclearDrives),
    [recentData, unclearDrives],
  );

  const view = getSidebarSearchView({
    hasQuery,
    queryTooShort,
    isFetching,
    searchFailed: isError,
    resultCount: results.length,
    recentLoading,
    recentFailed: isLoadError(recentIsError, recentError),
    recentCount: recentFiles.length,
  });

  // Only the row-bearing views feed keyboard navigation / Enter selection;
  // skeleton and empty views expose no rows to land on. Memoised so the
  // selection callbacks below keep a stable identity across renders.
  const visibleFiles = useMemo(
    () => (view === "results" ? results : view === "recent" ? recentFiles : []),
    [view, results, recentFiles],
  );
  const clampedActive = Math.min(
    activeIndex,
    Math.max(0, visibleFiles.length - 1),
  );

  // Entrance transition + body scroll lock + Esc handling, scoped to the
  // palette's lifetime (it unmounts on close).
  useEffect(() => {
    setShown(true);
    inputRef.current?.focus();

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  // Closing gives focus back to what had it before the palette opened, or
  // to the Search files field, never to the page's body. Mount-only: the
  // effect above re-runs whenever its `onClose` changes.
  useEffect(() => {
    const previous = openedFrom;
    const fallback = returnFocusTo;
    return () => {
      const target =
        previous && previous !== document.body && previous.isConnected ? previous : fallback?.current;
      target?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tab stays inside the palette: it is modal, and the page behind it is
  // inert to the eye. The rows are reached with the arrow keys (they are
  // the field's options), so Tab moves between the field and Clear.
  const handleDialogKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const stops = Array.from(
      dialog.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"]):not([disabled])'),
    );
    if (stops.length === 0) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  // Reset the highlight whenever the query changes (the list underneath it
  // changes too). Clamping above keeps it valid as a list shrinks.
  useEffect(() => setActiveIndex(0), [value]);

  // Keep the highlighted row scrolled into view as arrow keys move it.
  useEffect(() => {
    rowRefs.current[clampedActive]?.scrollIntoView({ block: "nearest" });
  }, [clampedActive]);

  const handleSelect = useCallback(
    (file: FormattedUserFile) => onSelect(file, visibleFiles),
    [onSelect, visibleFiles],
  );

  const handleInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, visibleFiles.length - 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
      } else if (event.key === "Enter") {
        event.preventDefault();
        const file = visibleFiles[clampedActive];
        if (file) handleSelect(file);
      }
    },
    [visibleFiles, clampedActive, handleSelect],
  );

  const showRecentHeader =
    view === "recent" || view === "recent-loading" || view === "recent-empty" || view === "recent-failed";

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      role="presentation"
      onMouseDown={(event) => {
        // Close only on a true overlay click — clicks inside the panel
        // stopPropagation below, so they never reach here.
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "fixed inset-0 z-[100] flex items-start justify-center px-4 pt-[12vh]",
        "bg-drive-backdrop backdrop-blur-[2px] transition-opacity duration-150",
        shown ? "opacity-100" : "opacity-0",
      )}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        data-search-palette=""
        aria-label="Search files"
        onKeyDown={handleDialogKeyDown}
        onMouseDown={(event) => event.stopPropagation()}
        className={cn(
          "flex w-full max-w-[640px] flex-col overflow-hidden rounded-[14px] border",
          "border-drive-border bg-drive-raised shadow-popover-strong",
          "transition-[opacity,transform] duration-150",
          shown ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-1",
        )}
      >
        {/* Search field */}
        <div className="flex items-center gap-3 border-b border-drive-border px-4 py-[14px]">
          <Icons.Search className="size-[18px] flex-shrink-0 text-drive-text/30" />
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={handleInputKeyDown}
            role="combobox"
            aria-label="Search files"
            aria-autocomplete="list"
            aria-expanded={visibleFiles.length > 0}
            aria-controls={listId}
            aria-activedescendant={visibleFiles.length > 0 ? optionId(clampedActive) : undefined}
            placeholder="Search files"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 border-0 bg-transparent p-0 outline-none text-[15px] leading-6 font-medium text-drive-text placeholder:text-drive-text-subtle"
          />
          {hasQuery ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setValue("");
                inputRef.current?.focus();
              }}
              className={cn(
                "flex items-center justify-center rounded-md px-1.5 py-0.5",
                "text-drive-text/30 transition-colors hover:text-drive-text/60",
              )}
            >
              <Icons.Close className="size-4" />
            </button>
          ) : (
            <SearchShortcutHint />
          )}
        </div>

        {/* Results / recent uploads */}
        <div
          className="flex flex-col overflow-y-auto py-1"
          style={{ maxHeight: LIST_MAX_HEIGHT_PX }}
        >
          {showRecentHeader && (
            <div className="flex items-center gap-1.5 px-4 pb-1.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-drive-text-subtle">
              <Icons.Clock className="size-3.5" />
              <span>Last uploads</span>
            </div>
          )}

          {(view === "skeleton" || view === "recent-loading") &&
            Array.from({ length: SKELETON_ROW_COUNT }).map((_, index) => (
              <SkeletonRow key={`sidebar-search-skel-${index}`} index={index} />
            ))}

          {view === "query-too-short" && (
            <EmptyState
              title="Keep typing"
              description={SEARCH_TERM_TOO_SHORT_HINT}
            />
          )}

          {view === "search-failed" && (
            <div role="alert" className="flex items-center justify-between gap-3 px-4 py-6">
              <p className="text-body-03 text-drive-text">Couldn&apos;t search your files right now.</p>
              <Button variant="secondary" size="mini" onClick={refetch}>
                Try again
              </Button>
            </div>
          )}

          {view === "no-results" && (
            <EmptyState
              title="No matching results"
              description={`No files found matching "${trimmed}". Try a different search term.`}
            />
          )}

          {view === "recent-failed" && (
            <div role="alert" className="flex items-center justify-between gap-3 px-4 py-6">
              <p className="text-body-03 text-drive-text">Couldn&apos;t load your last uploads right now.</p>
              <Button variant="secondary" size="mini" onClick={() => void refetchRecent()}>
                Try again
              </Button>
            </div>
          )}

          {view === "recent-empty" && (
            <EmptyState
              title="No uploads yet"
              description="Files you upload will show up here for quick access."
            />
          )}

          <div
            role="listbox"
            id={listId}
            aria-label={view === "recent" ? "Last uploads" : "Search results"}
            className="flex flex-col"
          >
          {(view === "results" || view === "recent") &&
            visibleFiles.map((file, index) => {
              const { fileFormat } = getFilePartsFromFileName(file.name);
              const fileType = getFileTypeFromExtension(fileFormat || null);
              const { icon: Icon, color } = getFileIcon(
                fileType || "document",
                false,
              );
              // Second line: where the file is, "My Drive / Work". The size
              // only stands in when the drive is not known.
              const location = searchRowLocation(
                file,
                searchRowDriveName(
                  unclearDriveName(file) ?? file.label,
                  file.label ? driveStatuses.get(file.label)?.folderName : undefined,
                ),
              );
              const sizeText =
                typeof file.size === "number" && file.size > 0
                  ? formatBytes(file.size, 2)
                  : "";
              const subtitle = location ?? sizeText;
              const uploadedText = formatUploadedDate(file.createdAt);
              // These rows come from /search_files (recent uploads + search),
              // which is NOT deduped — two same-named files in different folders
              // both appear. fileId (server path_hash) is unique per file path
              // in a drive, so the two key them apart.
              const rowKey = `${file.label ?? ""}::${file.fileId || (file.actualFileName ?? file.name)}`;
              return (
                <button
                  key={rowKey}
                  ref={(el) => {
                    rowRefs.current[index] = el;
                  }}
                  type="button"
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === clampedActive}
                  tabIndex={-1}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => handleSelect(file)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2 text-left transition-colors",
                    "focus-visible:outline-none",
                    index === clampedActive
                      ? "bg-drive-row-active"
                      : "bg-transparent",
                  )}
                >
                  <Icon className={cn("size-5 flex-shrink-0", color)} />
                  {/* Name on top, where it is as a muted line below it. */}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body-03 text-drive-text">
                      {file.name}
                    </span>
                    {subtitle && (
                      <span className="truncate text-body-04 text-drive-text-subtle" title={location ?? undefined}>
                        {subtitle}
                      </span>
                    )}
                  </span>
                  {/* Uploaded date replaces the old right-aligned size cell. */}
                  {uploadedText && (
                    <span className="flex-shrink-0 whitespace-nowrap text-body-04 text-drive-text-subtle">
                      {uploadedText}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default SidebarSearchModal;
