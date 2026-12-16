"use client";

import { FC, Fragment } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { resolveBreadcrumbBack } from "./breadcrumbBack";
import { cn } from "@/lib/utils";
import { dropStateClass, useMoveDropTarget } from "./move/useMoveDnd";

/**
 * One node in the drive breadcrumb path. The last segment in the array is
 * rendered "active" (current location, no click handler executed). All
 * preceding segments are rendered "inactive" and clickable.
 */
export interface BreadcrumbSegment {
  /** Visible label, e.g. the sync folder display name or a nested folder name. */
  label: string;
  /** Click handler that moves the user back to this segment. */
  onClick?: () => void;
  /** Optional tooltip — useful when `label` is truncated. */
  title?: string;
  /**
   * Drive-relative folder this crumb names, when items dragged onto it
   * should move there ("" for the drive's top level). Unset takes no drop.
   */
  dropPath?: string;
}

interface SyncFolderBreadcrumbProps {
  /** Click handler for the fixed root segment — switches drive to the cards view. */
  onLocalClick: () => void;
  /**
   * Path segments rendered AFTER "Local". Empty when the user is on the
   * Local cards view. First entry is the top-level sync folder; subsequent
   * entries are nested folders the user has dived into.
   */
  segments: BreadcrumbSegment[];
  /** Optional overrides for the outer nav — used when embedding inline with action buttons. */
  className?: string;
  /**
   * No root segment: the page is pinned to one drive (Captures), so the
   * drive is the top and there is no folder list above it to go back to.
   */
  hideRoot?: boolean;
  /**
   * The root crumb's words when the drive was opened from another page
   * (`DriveRoute.parent`, "Shared"). Defaults to "My Drive", the
   * Drive page's folder list.
   */
  rootLabel?: string;
  /**
   * The trail stands as the page's title, in its type and with a bare back
   * arrow. Otherwise it is a small line under a page that has its own title.
   */
  asPageTitle?: boolean;
}

/**
 * The root segment reads "My Drive" for every folder, wherever it is synced,
 * as the sidebar and the top bar name that page.
 *
 * It used to say "Local" or "Remote" depending on the drive, which named
 * an implementation detail the user has no reason to hold: both click
 * through to the SAME place — the full folder list — so two labels for
 * one destination only invited the question of what the difference was.
 * Whether a folder is on this machine is now shown on its own row, which
 * is where it is actually useful.
 */
const ROOT_LABEL = "My Drive";

const SEGMENT_BASE = "whitespace-nowrap font-medium";
const SEGMENT_LINE = "text-body-03";
const SEGMENT_TITLE = "text-title";

const SEGMENT_INACTIVE =
  "text-drive-text-muted transition-colors hover:text-drive-text cursor-pointer";

const SEGMENT_ACTIVE = "text-drive-text";

const CHEVRON_CLASSES = "shrink-0 text-drive-text-subtle";

/** An ancestor crumb: navigates on click, and takes a drop mid-drag. */
const CrumbButton: FC<{ segment: BreadcrumbSegment; type: string }> = ({ segment, type }) => {
  const drop = useMoveDropTarget(segment.dropPath ?? null, segment.label, "crumb");
  return (
    <button
      ref={drop.setNodeRef}
      type="button"
      onClick={segment.onClick}
      className={cn(
        SEGMENT_BASE,
        type,
        SEGMENT_INACTIVE,
        "bg-transparent border-0 p-0 m-0 truncate max-w-[16rem] rounded-[4px]",
        drop.state && "px-1 text-drive-text",
        dropStateClass(drop.state),
      )}
      title={segment.title ?? segment.label}
    >
      {segment.label}
    </button>
  );
};

const SyncFolderBreadcrumb: FC<SyncFolderBreadcrumbProps> = ({
  onLocalClick,
  segments,
  className,
  hideRoot = false,
  rootLabel,
  asPageTitle = false,
}) => {
  const hasSegments = segments.length > 0;
  const type = asPageTitle ? SEGMENT_TITLE : SEGMENT_LINE;
  const BackIcon = asPageTitle ? ArrowLeft : ChevronLeft;
  const back = resolveBreadcrumbBack(segments, onLocalClick, { hideRoot, rootLabel });

  return (
    <nav
      aria-label="Sync folder breadcrumb"
      className={cn(
        "flex items-center gap-1 mt-6 mb-5 select-none min-w-0",
        className,
      )}
    >
      {/* Up one level. The trail alone was the only way out of a folder,
          and reading it means working out which word is your parent. This
          says it plainly and is the first thing in the row, where a back
          control is looked for. */}
      {back && (
        <button
          type="button"
          onClick={back.go}
          aria-label={back.label}
          title={back.label}
          className={cn(
            "mr-1 inline-flex shrink-0 items-center justify-center rounded-md text-drive-icon transition-colors",
            "hover:bg-drive-row-active hover:text-drive-text",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
            asPageTitle ? "size-8" : "size-[26px] border border-drive-border",
          )}
        >
          <BackIcon className={asPageTitle ? "size-[19px]" : "size-4"} />
        </button>
      )}
      {!hideRoot && (
        <button
          type="button"
          onClick={onLocalClick}
          className={cn(
            SEGMENT_BASE,
            type,
            hasSegments ? SEGMENT_INACTIVE : SEGMENT_ACTIVE,
            "bg-transparent border-0 p-0 m-0 shrink-0",
          )}
        >
          {rootLabel ?? ROOT_LABEL}
        </button>
      )}
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        return (
          <Fragment key={`${index}-${segment.label}`}>
            {(!hideRoot || index > 0) && (
              <ChevronRight
                aria-hidden
                className={cn(CHEVRON_CLASSES, asPageTitle ? "size-[18px]" : "size-[14px]")}
              />
            )}
            {isLast ? (
              <span
                className={cn(
                  SEGMENT_BASE,
                  type,
                  SEGMENT_ACTIVE,
                  "truncate max-w-[20rem]",
                )}
                title={segment.title ?? segment.label}
              >
                {segment.label}
              </span>
            ) : (
              <CrumbButton segment={segment} type={type} />
            )}
          </Fragment>
        );
      })}
    </nav>
  );
};

export default SyncFolderBreadcrumb;
