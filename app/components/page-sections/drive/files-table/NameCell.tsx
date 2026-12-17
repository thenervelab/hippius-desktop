import { FC, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileTypes } from "@/lib/types/fileTypes";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { nameActivation } from "@/app/lib/selection/nameActivation";
import { cn } from "@/lib/utils";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { pageFolderHref, useDriveRoute } from "@/components/page-sections/drive/driveRoute";
import { buildFolderPath } from "@/app/utils/folderPathUtils";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import SharedLinkBadge from "@/components/page-sections/drive/SharedLinkBadge";
import CaptureLinkActions from "@/components/page-sections/drive/CaptureLinkActions";
import { CAPTURES_ROUTE } from "@/app/lib/routes";
import FolderSharingMark from "@/components/page-sections/drive/FolderSharingMark";
import { StarMark } from "@/components/page-sections/drive/StarMark";
import { FILE_TABLE_META_COLOR } from "./fileTableStyles";
import SyncQueueOverallProgress from "@/app/(pages)/SyncQueueOverallProgress";
import StatusPill from "@/components/ui/StatusPill";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";
import {
  useFileLiveProgress,
  type LiveFileStatus,
} from "@/app/lib/hooks/useFileLiveProgress";
import {
  useFileFailure,
  useRetryFailure,
} from "@/app/lib/hooks/useFileFailure";
import { failureMessage, isRetryableFailure } from "@/app/lib/utils/failureMessage";
import { folderShareRelativePath } from "@/app/lib/utils/folderShareGating";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";
import type { FileFailureRecord } from "@/app/lib/types/fileFailure";

// Mirrors `FormattedUserFile.syncStatus`. `failed` is the FE-facing label for a
// snapshot file whose Rust-side `FileProgressStatus` is `Error` — e.g. an
// upload that hit HTTP 402 and won't be retried this cycle. We deliberately
// expose it as a separate status (rather than collapsing into `uploading`) so
// the icon, tooltip, and pulse semantics stay truthful.
type SyncStatusType =
  | "synced"
  | "pending"
  | "uploading"
  | "downloading"
  | "failed"
  | "unknown"
  | "excluded"
  | "hidden";

type NameCellProps = {
  rawName: string;
  actualName?: string;
  arionHash: string;
  className?: string;
  isAssigned: boolean;
  fileType?: FileTypes;
  /** Opens the file, from its name. Left out where there is nothing to open it in. */
  onOpen?: () => void;
  isFolder?: boolean;
  source?: string;
  mainReqHash?: string;
  syncStatus?: SyncStatusType;
  /** Drive label for this file. Required for the per-file shared
   *  badge to look the file up in the shares index — the badge
   *  silently no-ops when missing, so old call sites keep working. */
  label?: string;
  /** Parent folder's path inside the sync drive (e.g.
   *  "MyDrive/Photos/2024"). Set by ExpandedFolderRows so that clicking
   *  a folder name in an inline-expanded subtree produces a URL that
   *  reflects the full path, not whatever the current URL still shows.
   *  When unset, the previous URL-driven behaviour is preserved. */
  parentSubFolderPath?: string;
  /** How long (ms) to keep the "Synced" pill visible after a file
   *  finishes syncing during the current session. After this elapses
   *  the badge hides so static, long-synced rows stay visually quiet.
   *  Defaults to 5000ms. */
  syncedBadgeMs?: number;
  /** Opens share-link management for this row. Passed through to the
   *  shared-link badge so clicking the link icon manages the share
   *  instead of opening the file preview. Gets the row's share ids. */
  /** The row's file, handed to the Captures page's Insights button for its sheet's thumbnail. */
  file?: FormattedUserFile;
  onManageShare?: (shareRowIds: string[]) => void;
};

type BadgeStatus = LiveFileStatus | "excluded" | "hidden";

/**
 * Maps the row's static `syncStatus` prop (server-reported) plus the
 * live snapshot status into a single badge state. Live wins so an
 * upload mid-flight overrides a stale "pending" from the index; the
 * fallback narrows the broader `SyncStatusType` union (which also
 * carries the non-visible "unknown" / "excluded" tags) into just the
 * five states the badge renders.
 */
function resolveBadgeStatus(
  live: LiveFileStatus | null,
  prop: SyncStatusType | undefined,
): BadgeStatus | null {
  if (live) return live;
  if (!prop) return null;
  if (
    prop === "pending" ||
    prop === "uploading" ||
    prop === "downloading" ||
    prop === "failed" ||
    prop === "synced" ||
    prop === "excluded" ||
    prop === "hidden"
  ) {
    return prop;
  }
  return null;
}

/** Inline status indicator shown after the file name. Matches the Figma
 *  dashboard-table badges: solid pills for terminal states ("Pending",
 *  "Failed") and the small progress circle from the sync widget for live
 *  transfers. The "synced" indicator auto-hides after `syncedBadgeMs` so
 *  the row only celebrates fresh transitions — already-synced files at
 *  page load remain visually quiet.
 */
const FileStatusBadge: FC<{
  status: BadgeStatus | null;
  progressPercent: number | null;
  syncedBadgeMs: number;
  /** Persisted failure for this row, if any — drives the "why" tooltip. */
  failure?: FileFailureRecord | null;
  /** Retry handler; when present the Failed pill becomes click-to-retry. */
  onRetry?: () => void;
  retrying?: boolean;
}> = ({ status, progressPercent, syncedBadgeMs, failure, onRetry, retrying }) => {
  // Tracks whether the live `synced` indicator is still within its
  // post-completion window. We start at `null` so the initial mount
  // doesn't count as a transition (already-synced rows shouldn't flash).
  const [syncedExpired, setSyncedExpired] = useState(false);
  const prevStatusRef = useRef<BadgeStatus | null>(null);

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;

    if (status !== "synced") {
      setSyncedExpired(false);
      return;
    }
    if (prev === null || prev === "synced") {
      // Initial mount as already-synced, or no real transition — keep the
      // badge hidden so legacy rows don't sprout a fresh-completion pill.
      setSyncedExpired(true);
      return;
    }
    setSyncedExpired(false);
    const timer = setTimeout(() => setSyncedExpired(true), syncedBadgeMs);
    return () => clearTimeout(timer);
  }, [status, syncedBadgeMs]);

  if (!status) return null;

  // Hover tooltips mirror the wording from the SyncStatusDialog
  // header so the user gets the same "where is this file in the sync
  // pipeline" cue even though the per-row badge has no inline text for
  // the progress states. The percent on uploading/downloading is the
  // bucketed value already; the snapshot may not have produced one yet
  // (indeterminate) in which case we omit it from the label.
  const renderPercent = (n: number | null) =>
    n === null ? "" : ` ${n}%`;

  if (status === "excluded" || status === "hidden") {
    const isHidden = status === "hidden";
    return (
      <CustomTooltip2
        side="top"
        tooltipContent={
          isHidden
            ? "Hidden files are not synced. The engine skips names that start with a dot."
            : "This file is excluded from sync on this device."
        }
      >
        <span
          data-testid={isHidden ? "sync-status-hidden" : "sync-status-excluded"}
          className="inline-flex h-5 shrink-0 items-center rounded-full bg-[#efefef] px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-text-muted dark:bg-drive-raised"
        >
          {isHidden ? "Hidden" : "Excluded"}
        </span>
      </CustomTooltip2>
    );
  }

  if (status === "pending") {
    return (
      <CustomTooltip2
        side="top"
        tooltipContent="Waiting in the sync queue. The transfer will start shortly."
      >
        <span data-testid="sync-status-pending" className="inline-flex shrink-0">
          <StatusPill state={{ kind: "pending" }} />
        </span>
      </CustomTooltip2>
    );
  }

  if (status === "failed") {
    // The tooltip shows the *reason* (from the persisted failure record) and
    // the pill is click-to-retry when a retry handler is available.
    const reason = failure
      ? failureMessage(failure)
      : "This file failed to sync. Please try again.";
    const canRetry = Boolean(onRetry) && !retrying;
    return (
      <CustomTooltip2
        side="top"
        tooltipContent={canRetry ? `${reason} Click to retry.` : reason}
      >
        <span
          data-testid="sync-status-failed"
          role={onRetry ? "button" : undefined}
          tabIndex={onRetry ? 0 : undefined}
          aria-label={onRetry ? "Upload failed — click to retry" : "Upload failed"}
          onClick={
            onRetry
              ? (e) => {
                  // Don't let the retry click bubble into the row's open/preview.
                  e.stopPropagation();
                  e.preventDefault();
                  if (canRetry) onRetry();
                }
              : undefined
          }
          className={cn("inline-flex shrink-0 rounded-full", onRetry && "cursor-pointer")}
        >
          <StatusPill state={{ kind: "error" }} label={retrying ? "Retrying…" : "Failed"} />
        </span>
      </CustomTooltip2>
    );
  }

  if (status === "synced") {
    if (syncedExpired) return null;
    return (
      <span
        data-testid="sync-status-synced"
        aria-label="Synced"
        className="inline-flex shrink-0 items-center"
      >
        <SyncQueueOverallProgress
          percentage={100}
          tone="progress"
          showLabel={false}
          size="sm"
          tooltipContent="Successfully synced to the Hippius network."
        />
      </span>
    );
  }

  // uploading / downloading — small progress circle, no label text per
  // the Figma. Falls back to indeterminate when the snapshot hasn't
  // reported a percentage yet so we don't display a stale 0%.
  const testId =
    status === "uploading"
      ? "sync-status-uploading"
      : "sync-status-downloading";
  const indeterminate = progressPercent === null;
  const tooltipText =
    status === "uploading"
      ? `Uploading${renderPercent(progressPercent)} — Your file is being synced to the Hippius network. This process may take a few minutes.`
      : `Downloading${renderPercent(progressPercent)} — Your file is being downloaded from the Hippius network.`;
  return (
    <span
      data-testid={testId}
      aria-label={status === "uploading" ? "Uploading" : "Downloading"}
      className="inline-flex shrink-0 items-center"
    >
      <SyncQueueOverallProgress
        percentage={progressPercent}
        tone="progress"
        showLabel={false}
        size="sm"
        indeterminate={indeterminate}
        tooltipContent={tooltipText}
      />
    </span>
  );
};

/** A name that opens something says so with a thin line, and keeps its colour. */
const NAME_OPENS_CLASS = "decoration-1 underline-offset-2 hover:underline";

const NameCell: FC<NameCellProps> = ({
  rawName,
  actualName,
  arionHash,
  className,
  fileType,
  onOpen,
  isFolder = false,
  source,
  mainReqHash,
  syncStatus,
  label,
  parentSubFolderPath,
  syncedBadgeMs = 5000,
  onManageShare,
  file,
}) => {
  const { icon: Icon, color } = getFileIcon(fileType, isFolder);
  const { getParam } = useUrlParams();
  // A folder opens on the page this list is on (Drive, or Captures).
  const driveRoute = useDriveRoute();
  // On Captures a file's link sits with its Insights at the cell's end
  // (`CaptureLinkActions`), not after the name.
  const onCaptures = driveRoute.basePath === CAPTURES_ROUTE;
  const router = useRouter();
  // Folder rows never carry their own sync state — the badge only renders
  // for files, so skip the snapshot subscription work for folders.
  const live = useFileLiveProgress(actualName, rawName, label);
  const badgeStatus = isFolder
    ? null
    : resolveBadgeStatus(live.status, syncStatus);

  const mainFolderHash = getParam("mainFolderCid", "");
  const folderActualName = isFolder ? actualName || "" : "";
  // When the caller hands us a runtime-known parent path (inline-expanded
  // subtree), its first segment is the authoritative `mainFolderActualName`
  // and the whole string is the authoritative `subFolderPath`. Falling back
  // to URL params at this point would re-introduce the deep-click bug.
  const trimmedParentPath =
    parentSubFolderPath?.replace(/^\/+|\/+$/g, "") ?? "";
  const parentMainFolder = trimmedParentPath
    ? (trimmedParentPath.split("/")[0] ?? "")
    : "";
  const mainFolderActualName = trimmedParentPath
    ? parentMainFolder
    : getParam("mainFolderActualName", isFolder ? actualName || "" : "");
  const subFolderPath = trimmedParentPath
    ? trimmedParentPath
    : getParam("subFolderPath", "");

  // The persisted "why it failed" record + a retry handler for this row,
  // looked up by the file's drive-relative path exactly as the row menu
  // does. The drive query is shared across all rows (TanStack dedupe);
  // folders pass no path, so they read it for free.
  const fileRelativePath = isFolder
    ? undefined
    : resolveRowRelativePath(subFolderPath, actualName || rawName);
  const failure = useFileFailure(label, fileRelativePath);
  const { retryFile } = useRetryFailure(label);

  const effectiveMainFolderHash = mainFolderHash || arionHash;
  const folderRelativePath = isFolder
    ? folderShareRelativePath(
        { name: rawName, actualFileName: actualName },
        subFolderPath,
      )
    : undefined;

  // Build the folder path for navigation
  const {
    mainFolderActualName: newMainFolder,
    subFolderPath: newSubFolderPath,
  } = buildFolderPath(
    folderActualName,
    effectiveMainFolderHash,
    mainFolderActualName || folderActualName,
    subFolderPath,
  );

  const folderUrl = {
    pathname: driveRoute.basePath,
    query: {
      mainFolderCid: effectiveMainFolderHash ?? "",
      folderCid: arionHash ?? "",
      folderName: rawName ?? "",
      folderActualName: actualName ?? "",
      mainFolderActualName: newMainFolder ?? "",
      subFolderPath: newSubFolderPath ?? "",
      folderSource: source || "",
      mainReqHash: mainReqHash,
    },
  };

  // A page whose rows come from many drives (Starred) says where a folder
  // opens; elsewhere the Drive's own link above.
  const pageHref = isFolder && file ? pageFolderHref(driveRoute, file, parentSubFolderPath) : null;
  // The icon opens with the name: they read as one thing.
  const folderHref = pageHref ?? `${folderUrl.pathname}?${new URLSearchParams(
    Object.entries(folderUrl.query).map(([key, value]) => [key, value ?? ""]),
  )}`;
  const folderName = nameActivation(() => router.push(folderHref));
  const fileName = onOpen && !isFolder ? nameActivation(onOpen) : undefined;
  // Where the row lives, on a list that mixes drives (Starred). Beside the
  // name rather than in its suffix: the suffix's width comes off the name's.
  const location = file?.location ? (
    <span
      data-testid="name-cell-location"
      title={file.location}
      className={cn("ml-2 min-w-0 max-w-[45%] shrink truncate text-body-04", FILE_TABLE_META_COLOR)}
    >
      {file.location}
    </span>
  ) : null;

  return (
    // `@container`: the folder sharing mark's Manage access button reads the
    // name cell's width to choose between words and an icon.
    <div className={cn("@container w-full min-w-0", className)} draggable={false}>
      {isFolder ? (
        <div className="flex items-center min-w-0">
          <Icon className={cn("mr-2 size-4 flex-shrink-0 cursor-pointer", color)} {...folderName} />
          <MiddleTruncatedName
            name={rawName}
            className="text-body-04 text-drive-text-body"
            textClassName={NAME_OPENS_CLASS}
            action={{ href: folderHref, ...folderName }}
            suffix={
              <>
                {/* A whole drive's row (Starred) has no folder path to
                    look a link or a folder share up by. */}
                {!file?.isDriveRoot && (
                  <>
                    <SharedLinkBadge
                      label={label}
                      actualName={actualName}
                      isFolder
                      // `subFolderPath` already folds `parentSubFolderPath` in
                      // (see above), so this resolves the same drive-relative
                      // path the share menu item mints with.
                      folderRelativePath={folderRelativePath}
                      onManageShare={onManageShare}
                      className="ml-1.5"
                    />
                    {/* Shared on its own (a folder invite or grant): the same
                        path the "Share folder" item invites to. */}
                    <FolderSharingMark
                      label={label}
                      folderPath={folderRelativePath}
                      folderName={rawName}
                      className="ml-1.5"
                    />
                  </>
                )}
                {file && <StarMark file={file} basePath={subFolderPath} className="ml-2" />}
              </>
            }
          />
          {location}
        </div>
      ) : (
        // One layout for every file row, in Drive, Captures and Recent Files:
        // type icon, the name (middle-truncated, full name in its tooltip),
        // the link icon right after it, then a trailing group at the cell's
        // right edge. The Insights pill ends that group, so every row's pill
        // lines up in one column whatever the name's length; the sync status
        // badge comes before the group.
        <div className="flex items-center min-w-0 w-full gap-2">
          <div className="flex items-center min-w-0 flex-1">
            <Icon
              className={cn("mr-2 size-4 flex-shrink-0", fileName && "cursor-pointer", color)}
              {...fileName}
            />
            <MiddleTruncatedName
              name={rawName}
              className="text-body-04 text-drive-text-body"
              textClassName={fileName && NAME_OPENS_CLASS}
              action={fileName}
              suffix={
                // Looks the file's links up by its drive-relative path, as
                // its menu does: a row inside a folder carries only its own
                // name in `actualName`.
                <>
                  {onCaptures ? null : (
                    <SharedLinkBadge
                      label={label}
                      actualName={fileRelativePath}
                      onManageShare={onManageShare}
                      fileSize={file?.size}
                      className="ml-1.5"
                    />
                  )}
                  {file && <StarMark file={file} basePath={subFolderPath} className="ml-2" />}
                </>
              }
            />
          </div>
          {/* Before the state, so the states line up at the cell's end whatever
              the place is called. */}
          {location}
          <FileStatusBadge
            status={badgeStatus}
            progressPercent={live.progressPercent}
            syncedBadgeMs={syncedBadgeMs}
            failure={failure}
            onRetry={
              // Gated on the KIND, not merely on a failure existing: a
              // quarantined file cannot be retried from here (see
              // `isRetryableFailure`), and offering the affordance would
              // contradict the very copy this badge is showing.
              failure && isRetryableFailure(failure.kind)
                ? () => retryFile.mutate(failure.relativePath)
                : undefined
            }
            retrying={retryFile.isPending}
          />
          <div data-testid="name-cell-trailing" className="flex shrink-0 items-center gap-2 empty:hidden">
            {/* Captures page only: the link and its Insights, as icons. */}
            <CaptureLinkActions
              label={label}
              actualName={fileRelativePath}
              fileName={actualName || rawName}
              file={file}
              onManageShare={onManageShare}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default NameCell;
