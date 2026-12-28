"use client";

// What the Size, Date Added and menu cells of a row say, for the table's own
// rows and the ones in an expanded folder, so the two never disagree.

import { MoreVertical } from "lucide-react";

import { FormattedTimestamp } from "@/app/components/ui";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isKnownEmptyFolder } from "@/lib/utils/emptyFolder";
import { formatBytesFromBigInt } from "@/lib/utils/formatBytes";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import {
  getFileTypeDisplayLabel,
  getFileTypeFromExtension,
} from "@/lib/utils/getTileTypeFromExtension";
import { omitsBilledSize } from "@/lib/utils/syncStatusDisplay";
import { cn } from "@/lib/utils";

import { FILE_TABLE_META_COLOR, FILE_TABLE_META_TEXT_CLASS, FILE_TABLE_ROW_MENU_CLASS } from "./fileTableStyles";

/** A fact nobody knows: a dash, never an empty cell or a 0. */
const UNKNOWN = "—";

/**
 * A row's size. An empty file is "0 B", and so is a folder known to be empty,
 * as on the web. A folder that says 0 otherwise, or a row that says nothing,
 * does not know its size.
 */
export function sizeText(file: FormattedUserFile): string {
  if (file.tempData) return "...";
  if (omitsBilledSize(file.syncStatus)) return UNKNOWN;
  const known = file.size || (file.isFolder ? isKnownEmptyFolder(file) : file.size === 0);
  if (!known) return UNKNOWN;
  return formatBytesFromBigInt(BigInt(file.size ?? 0));
}

export function SizeCell({ file }: { file: FormattedUserFile }) {
  return <div className={FILE_TABLE_META_TEXT_CLASS}>{sizeText(file)}</div>;
}

/** The drive and folder a row lives in, on a list that mixes drives (Starred). A whole drive has none. */
export function LocationCell({ file }: { file: FormattedUserFile }) {
  return (
    <div className={FILE_TABLE_META_TEXT_CLASS} title={file.location || undefined}>
      {file.location || UNKNOWN}
    </div>
  );
}

export function DateCell({ file }: { file: FormattedUserFile }) {
  if (!file.createdAt) return <div className={FILE_TABLE_META_TEXT_CLASS}>{UNKNOWN}</div>;
  return (
    <div className="truncate">
      <FormattedTimestamp timestamp={file.createdAt} className={`text-body-04 ${FILE_TABLE_META_COLOR}`} />
    </div>
  );
}

/** "PDF", "Image", "Folder": what the Type sort orders by. */
export function typeLabel(file: FormattedUserFile): string {
  if (file.isFolder) return "Folder";
  const { fileFormat } = getFilePartsFromFileName(file.name);
  return getFileTypeDisplayLabel(getFileTypeFromExtension(fileFormat || null));
}

/** The three dots. Takes a menu trigger's props (`asChild`). */
export function RowMenuButton({
  name,
  className,
  ...props
}: React.ComponentPropsWithRef<"button"> & { name: string }) {
  return (
    <button
      type="button"
      aria-label={`Actions for ${name}`}
      className={cn(
        "flex items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
        FILE_TABLE_ROW_MENU_CLASS,
        className,
      )}
      {...props}
    >
      <MoreVertical aria-hidden className="size-4" />
    </button>
  );
}
