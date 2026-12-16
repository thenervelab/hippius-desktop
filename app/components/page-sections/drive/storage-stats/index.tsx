import { FC } from "react";
import { Database, Folders } from "lucide-react";
import { STATS_UNAVAILABLE } from "../driveIndexerStatus";
import StorageStateItem from "./StorageStateItem";

interface StorageStateListProps {
  /** Left out where the size is already on screen (Overview's storage card). */
  storageUsed?: string;
  numberOfFiles?: number | string;
  /**
   * Console parity: "Drive size:" inside someone else's drive, "Total size:"
   * on a Shared with me list, "Storage Used:" on own drives. Never the old
   * catch-all "Total Storage:".
   */
  storageLabel?: string;
}

const isKnown = (figure: string | number | undefined): figure is string | number =>
  figure !== undefined && figure !== STATS_UNAVAILABLE;

/**
 * A list's size and file count. A figure that could not be read is left out:
 * a 0 would claim the list is empty, and a dash beside a label says nothing.
 */
const StorageStateList: FC<StorageStateListProps> = ({
  storageUsed,
  numberOfFiles,
  storageLabel = "Storage Used:",
}) => {
  const showSize = isKnown(storageUsed);
  const showFiles = isKnown(numberOfFiles);
  if (!showSize && !showFiles) return null;
  return (
    <div className="flex items-center gap-[5.5px] whitespace-nowrap">
      {showSize && (
        <StorageStateItem
          icon={<Database className="size-[14px]" strokeWidth={1.5} />}
          value={storageUsed}
          label={storageLabel}
        />
      )}
      {showSize && showFiles && (
        <span aria-hidden className="size-[2.5px] shrink-0 rounded-full bg-drive-accent-link" />
      )}
      {showFiles && (
        <StorageStateItem
          icon={<Folders className="size-[14px]" strokeWidth={1.5} />}
          value={numberOfFiles}
          label="Files:"
        />
      )}
    </div>
  );
};

export default StorageStateList;
