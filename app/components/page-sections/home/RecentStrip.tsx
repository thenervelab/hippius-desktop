"use client";

import { useCallback, useState, type FC } from "react";
import Image from "next/image";
import { Clock4 } from "lucide-react";

import { cn } from "@/app/lib/utils";
import useRecentUploads from "@/app/lib/hooks/useRecentUploads";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import {
  evictResolvedThumbnailUrl,
  useThumbnail,
} from "@/app/lib/hooks/useThumbnail";
import { downloadFile } from "@/app/lib/utils/downloadFile";
import { getFileIcon } from "@/app/lib/utils/fileTypeUtils";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import { getFileTypeFromExtension } from "@/lib/utils/getTileTypeFromExtension";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import { UnifiedMediaDialog } from "@/app/components/page-sections/drive/file-preview";
import DeleteFileConfirmDialog from "@/app/components/page-sections/drive/DeleteFileConfirmDialog";
import { SKELETON_CLASS } from "@/components/ui/SkeletonLoader";

/** The design shows seven tiles; the strip scrolls sideways past the card. */
const RECENT_LIMIT = 7;
const THUMB_MAX_DIM = 320;

const TILE_CLASS =
  "relative flex h-[109px] w-[162px] shrink-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-[10px] border border-drive-border bg-drive-surface px-3 text-drive-text transition-colors hover:border-drive-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent";

/**
 * One recent upload: its image thumbnail filling the tile, or the file-type
 * icon above the name for everything else (and while a thumbnail is not
 * ready). Opens the same viewer the search palette opens.
 */
const RecentTile: FC<{
  file: FormattedUserFile;
  onOpen: (file: FormattedUserFile) => void;
}> = ({ file, onOpen }) => {
  const { fileFormat } = getFilePartsFromFileName(file.name);
  const fileType = getFileTypeFromExtension(fileFormat || null);
  const isImage = fileType === "image";
  const thumb = useThumbnail(isImage ? file : null, { maxDim: THUMB_MAX_DIM });
  // A failed url degrades to the icon; storing the url (not a flag) lets a
  // later good url paint again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showThumb = isImage && thumb.url !== null && thumb.url !== failedUrl;
  const { icon: Icon, color } = getFileIcon(fileType ?? undefined, false);

  return (
    <li className="shrink-0">
      <button
        type="button"
        title={file.name}
        aria-label={`Preview ${file.name}`}
        onClick={() => onOpen(file)}
        className={TILE_CLASS}
      >
        {showThumb && thumb.url ? (
          <Image
            src={thumb.url}
            alt=""
            fill
            unoptimized
            className="object-cover"
            onError={() => {
              evictResolvedThumbnailUrl(file, THUMB_MAX_DIM);
              setFailedUrl(thumb.url);
            }}
          />
        ) : (
          <>
            <Icon className={cn("size-10", color)} />
            <span className="w-full truncate text-center text-[11px] font-medium leading-[14px]">
              {file.name}
            </span>
          </>
        )}
      </button>
    </li>
  );
};

/**
 * The Overview's Recent card: the account's latest uploads from
 * `get_recent_uploads` (every device, not only this one), newest first.
 */
const RecentStrip: FC<{ className?: string }> = ({ className }) => {
  const { data, isLoading, isError } = useRecentUploads(RECENT_LIMIT);
  const files = (data ?? []).filter((file) => !file.isFolder);

  const [selected, setSelected] = useState<FormattedUserFile | null>(null);
  const [toDelete, setToDelete] = useState<FormattedUserFile | null>(null);
  const handleDownload = useCallback(
    (file: FormattedUserFile, address: string) => downloadFile(file, address),
    [],
  );
  // The viewer's trash button deletes directly, behind a confirm: this card
  // has no selection bar for the drive page's selection flow.
  const handleViewerDelete = useCallback((file: FormattedUserFile) => {
    setSelected(null);
    setToDelete(file);
  }, []);

  return (
    <section
      aria-label="Recent"
      className={cn(
        "flex min-w-0 flex-col rounded-lg border border-drive-border bg-drive-muted shadow-bevel",
        className,
      )}
    >
      <h3 className="flex h-10 items-center gap-1 px-4 font-mono text-mono-label uppercase text-drive-accent-link">
        <Clock4 aria-hidden className="size-[18px]" strokeWidth={1.5} />
        Recent
      </h3>

      <div className="flex-1 overflow-hidden rounded-t-lg border-t border-drive-border bg-drive-surface py-4">
        {isLoading ? (
          <div aria-hidden className="flex gap-[9px] overflow-hidden px-4">
            {Array.from({ length: RECENT_LIMIT }).map((_, i) => (
              <div
                key={i}
                className={cn(
                  SKELETON_CLASS,
                  "h-[109px] w-[162px] shrink-0 rounded-[10px]",
                )}
              />
            ))}
          </div>
        ) : isError ? (
          <p role="alert" className="px-4 text-body-04 text-drive-text-muted">
            Couldn&apos;t load recent uploads.
          </p>
        ) : files.length === 0 ? (
          <p className="px-4 text-body-03 text-drive-text-muted">
            Nothing uploaded yet
          </p>
        ) : (
          <ul className="flex gap-[9px] overflow-x-auto px-4 pb-1">
            {files.map((file) => (
              <RecentTile
                key={`${file.arionHash}:${file.fileId ?? file.name}`}
                file={file}
                onOpen={setSelected}
              />
            ))}
          </ul>
        )}
      </div>

      {selected && (
        <FileSelectionProvider>
          <UnifiedMediaDialog
            file={selected}
            allFiles={files}
            onCloseClicked={() => setSelected(null)}
            onNavigate={setSelected}
            handleFileDownload={handleDownload}
            onDelete={handleViewerDelete}
          />
        </FileSelectionProvider>
      )}
      <DeleteFileConfirmDialog file={toDelete} onClose={() => setToDelete(null)} />
    </section>
  );
};

export default RecentStrip;
