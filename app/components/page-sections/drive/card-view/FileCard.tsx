import React, { useState, useEffect, useRef } from "react";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { cn } from "@/lib/utils";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";
import dynamic from "next/dynamic";
import { accountDisplayName } from "@/app/lib/shared-drives/accountLabel";
import { isSameUploader, uploaderKind } from "@/app/lib/shared-drives/uploaderFilter";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";
// import { Graphsheet } from "@/components/ui";
import { Play } from "lucide-react";
import Link from "next/link";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import SharedLinkBadge from "@/components/page-sections/drive/SharedLinkBadge";
import CaptureLinkActions from "@/components/page-sections/drive/CaptureLinkActions";
import { CAPTURES_ROUTE } from "@/app/lib/routes";
import FolderSharingMark from "@/components/page-sections/drive/FolderSharingMark";
import { StarMark } from "@/components/page-sections/drive/StarMark";
import { folderShareRelativePath } from "@/app/lib/utils/folderShareGating";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";
import { useUrlParams } from '@/app/utils/hooks/useUrlParams';
import { getFileUrl } from "@/app/lib/utils/fileUrlResolver";
import { formatShortDay } from "@/app/lib/utils/formatters/formatDate";
import { sharesPageHref } from "@/app/lib/utils/sharesPageLink";
import { useThumbnail, evictResolvedThumbnailUrl } from "@/app/lib/hooks/useThumbnail";
import { useInView } from "@/app/lib/hooks/useInView";
import { buildFolderPath } from '@/app/utils/folderPathUtils';
import { useRouter } from "next/navigation";
import { nameActivation } from "@/app/lib/selection/nameActivation";
import { entryKey } from "../highlightEntry";
import { pageFolderHref, useDriveRoute } from "../driveRoute";
/** Card thumbnail resolution — shared by the resolve and the evict-on-error. */
const CARD_THUMB_MAX_DIM = 256;

const BoringAvatar = dynamic(() => import("boring-avatars"), { ssr: false });
/** The identicon palette the account avatar uses elsewhere. */
const AVATAR_COLORS = ["#D3DFF8", "#183E91", "#3167DE", "#A6F4C5"];

/** "Nov 13", with the year once it is not this one. Seconds or ms. */
export function cardDate(createdAt: number | undefined): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt < 4_102_444_800 ? createdAt * 1000 : createdAt);
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 2000) return null;
  return formatShortDay(date);
}

/** What fits on a card's two lines of name, 170px each. */
const CARD_NAME_CHARS = 40;

/** A long name with its middle left out, so its end and its type still show. */
export function cardName(name: string): string {
  const letters = Array.from(name);
  if (letters.length <= CARD_NAME_CHARS) return name;
  return `${letters.slice(0, 24).join("")}…${letters.slice(-(CARD_NAME_CHARS - 25)).join("")}`;
}

interface FileCardProps {
  file: FormattedUserFile;
  state: "success" | "pending" | "error";
  /** Opens the file, from its name. Left out where there is nothing to open it in. */
  onOpen?: () => void;
  selected?: boolean;
  actionMenu: React.ReactNode;
  /** The card sits in a drive shared with this account: an unrecorded uploader is not "You" there. */
  memberDrive?: boolean;
  /** The drive's owner, known only in a shared drive. */
  driveOwnerSs58?: string;
  driveOwnerName?: string;
}

const FileCard: React.FC<FileCardProps> = ({
  file,
  state,
  onOpen,
  selected = false,
  actionMenu,
  memberDrive = false,
  driveOwnerSs58,
  driveOwnerName,
}) => {
  const { polkadotAddress } = useWalletAuth();
  // A folder opens on the page this grid is on (Drive, or Captures); a page
  // whose rows come from many drives (Starred) says where.
  const driveRoute = useDriveRoute();
  const { basePath } = driveRoute;
  const pageHref = file.isFolder ? pageFolderHref(driveRoute, file) : null;
  const { fileName, fileFormat } = getFilePartsFromFileName(file.name);
  const router = useRouter();
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [thumbnailError, setThumbnailError] = useState(false);
  const [isLoadingThumbnail, setIsLoadingThumbnail] = useState(false);
  const [loadAttempts, setLoadAttempts] = useState(0);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const fileIdRef = useRef<string>("");

  const fileType = getFileTypeFromExtension(fileFormat || null);
  const shouldLoadThumbnail = !file.isFolder && (fileType === "image" || fileType === "video");
  const isImageType = fileType === "image";

  // Lazy-load: only fetch a cloud thumbnail once the card scrolls into view.
  const [cardRef, inView] = useInView<HTMLDivElement>();
  // Images (local AND cloud-only — other devices / unsynced folders) resolve
  // through the shared thumbnailer; cloud fetches are gated on `inView`. Videos
  // keep the canvas-frame path in the effect below (local only for now).
  const imageThumb = useThumbnail(isImageType ? file : null, { enabled: inView, maxDim: CARD_THUMB_MAX_DIM });

  // An image url whose fetch fails degrades to the icon. Storing the FAILED
  // url (not a boolean like the video path's `thumbnailError`, which never
  // resets) lets a later successful url paint again, and the onError evicts
  // the hook's resolved-url cache so the next in-view resolution asks Rust —
  // which regenerates a deleted cache file — instead of re-serving the dead
  // url all session. Mirrors the viewer filmstrip's cell.
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);

  const displayName = cardName(file.name);
  const { icon: Icon, color } = getFileIcon(fileType ?? undefined, !!file.isFolder);

  const { getParam } = useUrlParams();

  // Get current path information for folder navigation
  const folderActualName = file.isFolder ? file.actualFileName || "" : "";
  const mainFolderHash = getParam("mainFolderCid", "");
  const mainFolderActualName = getParam("mainFolderActualName", folderActualName);
  const subFolderPath = getParam("subFolderPath", "");
  const fileRelativePath = resolveRowRelativePath(subFolderPath, file.actualFileName || file.name);
  const effectiveMainFolderHash = mainFolderHash || file.arionHash;
  const effectiveMainFolderActualName = mainFolderActualName || folderActualName;

  // Build the folder path for navigation
  const { mainFolderCid: newMainFolderHash, mainFolderActualName: newMainFolder, subFolderPath: newSubFolderPath } = buildFolderPath(
    folderActualName,
    effectiveMainFolderHash,
    effectiveMainFolderActualName,
    subFolderPath
  );

  // Reset thumbnail state when file changes
  useEffect(() => {
    // Generate a unique ID for this file to track changes
    const currentFileId = `${file.arionHash}-${file.name}`;

    // If the file changed, reset all thumbnail states
    if (fileIdRef.current !== currentFileId) {
      fileIdRef.current = currentFileId;
      setThumbnailUrl(null);
      setThumbnailError(false);
      setIsLoadingThumbnail(false);
      setLoadAttempts(0);

      // Clear any existing timeout
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    }
  }, [file.arionHash, file.name]);

  useEffect(() => {
    // Video-only: images now resolve through `useThumbnail` (which also handles
    // cloud-only files). This canvas-frame grab stays for local videos and is
    // deferred until the card is in view.
    if (
      fileType !== "video" ||
      !inView ||
      thumbnailUrl ||
      thumbnailError ||
      loadAttempts >= 2 ||
      isLoadingThumbnail ||
      file.isFolder
    ) {
      return;
    }

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    setIsLoadingThumbnail(true);
    setLoadAttempts((prev) => prev + 1);

    const handleError = () => {
      setThumbnailError(true);
      setIsLoadingThumbnail(false);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };

    const handleSuccess = (url: string) => {
      setThumbnailUrl(url);
      setIsLoadingThumbnail(false);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };

    try {
      const { url: localUrl, isLocal: isFromLocal } = getFileUrl(file);

      timeoutRef.current = setTimeout(handleError, 15000);

      // Cloud-only videos have no local URL to grab a frame from; fall back to
      // the file-type icon. Downloading a whole video just for a card frame is
      // too costly — only images go through the cached Rust thumbnailer.
      if (!isFromLocal || !localUrl) {
        handleError();
        return;
      }

      const video = document.createElement("video");
      video.src = localUrl;
      video.preload = "metadata";

      video.onloadedmetadata = () => {
        try {
          const seekTime = Math.min(1, video.duration * 0.25);
          video.currentTime = seekTime;

          video.onseeked = () => {
            try {
              const canvas = document.createElement("canvas");
              canvas.width = video.videoWidth || 300;
              canvas.height = video.videoHeight || 200;
              const ctx = canvas.getContext("2d");

              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL("image/jpeg");
                handleSuccess(dataUrl);
              } else {
                console.error(`Failed to get canvas context for ${file.name}`);
                handleError();
              }
            } catch (error) {
              console.error(`Failed to generate thumbnail for ${file.name}:`, error);
              handleError();
            }
          };
        } catch (error) {
          console.error(`Failed to seek video for ${file.name}:`, error);
          handleError();
        }
      };

      video.onerror = (error) => {
        console.warn(`Video load error for ${file.name}:`, error);
        handleError();
      };
    } catch (error) {
      console.error(`Thumbnail generation error for ${file.name}:`, error);
      handleError();
    }

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    file.arionHash,
    file.name,
    file.isFolder,
    fileType,
    inView,
    thumbnailUrl,
    thumbnailError,
    loadAttempts,
    isLoadingThumbnail
  ]);

  // Images come from the shared thumbnailer (local + cloud); videos from the
  // canvas grab above. One pair of display vars so the render stays uniform.
  const displayUrl = isImageType ? imageThumb.url : thumbnailUrl;
  const displayLoading = isImageType ? imageThumb.isLoading : isLoadingThumbnail;
  const displayFailed = isImageType
    ? !!imageThumb.error || (displayUrl !== null && displayUrl === failedImageUrl)
    : thumbnailError;

  const date = cardDate(file.createdAt);
  const kind = uploaderKind(file, { sessionSs58: polkadotAddress ?? undefined, driveOwnerSs58 });
  // Whoever last wrote the file is whoever uploaded it. Nothing recorded is
  // the drive owner's, as the list's Added by column has it: yours in a drive
  // of your own, and unknown where the owner is not known.
  const isYours =
    kind === "you" ||
    (kind === "unknown" && !memberDrive && Boolean(polkadotAddress)) ||
    (kind === "owner-unrecorded" && isSameUploader(driveOwnerSs58, polkadotAddress));
  const author = isYours
    ? { label: "You", seed: polkadotAddress ?? "" }
    : (kind === "owner" || kind === "owner-unrecorded") && driveOwnerSs58
      ? {
          label: accountDisplayName(driveOwnerSs58, driveOwnerName || file.uploadedByName),
          seed: driveOwnerSs58,
        }
      : kind === "member" && file.uploadedBy
        ? { label: accountDisplayName(file.uploadedBy, file.uploadedByName), seed: file.uploadedBy }
        : null;

  const nameClass = cn(
    "line-clamp-2 max-w-[170px] text-center text-body-03 text-drive-text-body",
    // A cut name fills its first line to the end, so its last letters fit the second.
    displayName === file.name ? "break-words" : "break-all",
  );
  const folderHref =
    pageHref ??
    `${basePath}?${new URLSearchParams({
      folderCid: file.arionHash ?? "",
      folderName: file.name,
      folderActualName: file.actualFileName ?? "",
      mainFolderCid: newMainFolderHash ?? "",
      mainFolderActualName: newMainFolder ?? "",
      subFolderPath: newSubFolderPath ?? "",
      folderSource: file.source ?? "",
      mainReqHash: file.mainReqHash ?? "",
    })}`;
  const folderName = nameActivation(() => router.push(folderHref));
  const openName = onOpen ? nameActivation(onOpen) : undefined;
  const nameOpens = "cursor-pointer decoration-1 underline-offset-2 hover:underline focus-visible:underline outline-none";

  return (
    <div
      ref={cardRef}
      // "Show in folder" finds the card by this (`highlightEntry.ts`).
      data-drive-entry={entryKey(file)}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "group relative flex w-full flex-col items-center gap-5 rounded-[10px] p-2 transition-colors",
        selected ? "bg-drive-row-selected" : "hover:bg-drive-muted",
        state === "pending" && "animate-pulse",
        state === "error" && "bg-drive-danger-soft",
      )}
    >
      <div className="relative flex h-[86px] w-full items-center justify-center">
        {shouldLoadThumbnail && displayUrl && !displayFailed ? (
          <div className="relative flex h-full max-w-full overflow-hidden rounded-[8px] border border-drive-border bg-drive-overlay">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={displayUrl}
              alt={fileName}
              draggable={false}
              className="h-full w-auto max-w-full object-contain"
              onError={() => {
                if (isImageType) {
                  evictResolvedThumbnailUrl(file, CARD_THUMB_MAX_DIM);
                  setFailedImageUrl(displayUrl);
                } else {
                  setThumbnailError(true);
                }
              }}
            />
            {fileType === "video" && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#000]/30 transition-colors group-hover:bg-[#000]/40">
                <div className="flex size-8 items-center justify-center rounded-full bg-[#000]/40">
                  <Play className="size-4 fill-white text-white" />
                </div>
              </div>
            )}
          </div>
        ) : shouldLoadThumbnail && displayLoading ? (
          <SkeletonBlock className="h-full w-[140px] max-w-full rounded-[8px]" />
        ) : (
          <div className="relative flex h-full w-[140px] max-w-full items-center justify-center overflow-hidden rounded-[8px] border border-drive-border bg-drive-overlay">
            {file.isFolder ? (
              <>
                <div className="absolute inset-0 bg-[radial-gradient(circle,_var(--drive-border)_1px,transparent_1.2px)] [background-size:16px_16px]" />
                <div className="relative flex size-10 items-center justify-center rounded-[10px] bg-drive-accent shadow-raised">
                  <Icon aria-hidden className="size-6 text-drive-on-accent" />
                </div>
              </>
            ) : (
              <Icon aria-hidden className={cn("relative size-10", color)} />
            )}
          </div>
        )}
        <div
          className={cn(
            "absolute right-1 top-1 z-10 transition-opacity",
            "opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {actionMenu}
        </div>
      </div>

      <div className="flex w-full min-w-0 flex-col items-center gap-1">
        {file.isFolder ? (
          <Link
            href={folderHref}
            draggable={false}
            title={file.name}
            data-row-name
            className={cn(nameClass, nameOpens)}
            {...folderName}
          >
            {displayName}
          </Link>
        ) : openName ? (
          <button type="button" title={file.name} data-row-name className={cn(nameClass, nameOpens)} {...openName}>
            {displayName}
          </button>
        ) : (
          <span title={file.name} className={nameClass}>
            {displayName}
          </span>
        )}
        {(author || date) && (
          <p className="flex max-w-full items-center justify-center gap-1 whitespace-nowrap text-[10px] font-medium leading-5 tracking-[-0.2px]">
            {author ? (
              <>
                <span aria-hidden className="size-[14px] shrink-0 overflow-hidden rounded-full">
                  <BoringAvatar colors={AVATAR_COLORS} name={author.seed} size={14} variant="pixel" square />
                </span>
                <span className="min-w-0 truncate text-drive-text-body">{author.label} modified</span>
              </>
            ) : null}
            {author && date ? <span aria-hidden className="size-0.5 shrink-0 rounded-full bg-drive-text-subtle" /> : null}
            {date ? <span className="shrink-0 text-drive-text-body/50">{date}</span> : null}
          </p>
        )}
        {/* Link, sharing and star marks, and a capture's Insights: each
            renders nothing when it does not apply. */}
        <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5 empty:hidden">
          {file.isFolder ? (
            <>
              <SharedLinkBadge
                label={file.label}
                actualName={file.actualFileName}
                isFolder
                // Same drive-relative resolution the card's share menu item
                // mints with (`shareTargetFor(file, currentSubfolderPath)`);
                // `subFolderPath` is the same URL param that prop carries.
                folderRelativePath={folderShareRelativePath(file, subFolderPath)}
                onManageShare={(ids) => router.push(sharesPageHref(ids))}
              />
              {/* Shared on its own. Compact: the card is narrow. */}
              <FolderSharingMark
                label={file.label}
                folderPath={folderShareRelativePath(file, subFolderPath)}
                folderName={file.name}
                compact
              />
            </>
          ) : (
            <>
              {/* Both look the file's links up by its drive-relative path, as
                  its menu does: a card inside a folder carries only its own
                  name in `actualFileName`. On Captures the link and its
                  Insights are the same two icons as on the list's rows. */}
              {basePath === CAPTURES_ROUTE ? (
                <CaptureLinkActions
                  label={file.label}
                  actualName={fileRelativePath}
                  fileName={file.actualFileName || file.name}
                  file={file}
                  onManageShare={(ids) => router.push(sharesPageHref(ids))}
                  fixedSlots={false}
                />
              ) : (
                <SharedLinkBadge
                  label={file.label}
                  actualName={fileRelativePath}
                  onManageShare={(ids) => router.push(sharesPageHref(ids))}
                  fileSize={file.size}
                />
              )}
            </>
          )}
          <StarMark file={file} basePath={subFolderPath} />
        </div>
      </div>
    </div>
  );
};

export default React.memo(FileCard);
