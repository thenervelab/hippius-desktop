"use client";

import { FC, Fragment } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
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

// The trail stands as the page's title wherever a drive is open.
const SEGMENT_BASE = "whitespace-nowrap text-title font-medium";

const SEGMENT_INACTIVE =
  "text-drive-text-muted transition-colors hover:text-drive-text cursor-pointer";

const SEGMENT_ACTIVE = "text-drive-text";

const CHEVRON_CLASSES = "size-[18px] shrink-0 text-drive-text-subtle";

/** An ancestor crumb: navigates on click, and takes a drop mid-drag. */
const CrumbButton: FC<{ segment: BreadcrumbSegment }> = ({ segment }) => {
  const drop = useMoveDropTarget(segment.dropPath ?? null, segment.label, "crumb");
  return (
    <button
      ref={drop.setNodeRef}
      type="button"
      onClick={segment.onClick}
      className={cn(
        SEGMENT_BASE,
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
}) => {
  const hasSegments = segments.length > 0;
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
            "-ml-[7px] mr-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-drive-text-muted transition-colors",
            "hover:bg-drive-row-active hover:text-drive-text",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
          )}
        >
          <ArrowLeft aria-hidden strokeWidth={1.5} className="size-6" />
        </button>
      )}
      {!hideRoot && (
        <button
          type="button"
          onClick={onLocalClick}
          className={cn(
            SEGMENT_BASE,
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
              <ChevronRight aria-hidden className={CHEVRON_CLASSES} />
            )}
            {isLast ? (
              <h1
                aria-current="page"
                className={cn(SEGMENT_BASE, SEGMENT_ACTIVE, "truncate max-w-[20rem]")}
                title={segment.title ?? segment.label}
              >
                {segment.label}
              </h1>
            ) : (
              <CrumbButton segment={segment} />
            )}
          </Fragment>
        );
      })}
    </nav>
  );
};

export default SyncFolderBreadcrumb;
