import { FC } from "react";
import { Database, Folders } from "lucide-react";
import { STATS_UNAVAILABLE } from "../driveIndexerStatus";
import StorageStateItem from "./StorageStateItem";

interface StorageStateListProps {
  /** Left out where the size is already on screen (Overview's storage card). */
  storageUsed?: string;
  numberOfFiles?: number | string;
  /**
   * What the size is of, where it is not this account's own: "Drive size:" in
   * somebody else's drive, "Total size:" on the list of shared ones.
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
  storageLabel = "Total Storage:",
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
        <span aria-hidden className="size-[2.5px] shrink-0 rounded-full bg-drive-text-faint" />
      )}
      {showFiles && (
        <StorageStateItem
          icon={<Folders className="size-[14px]" strokeWidth={1.5} />}
          value={numberOfFiles}
          label="File No:"
        />
      )}
    </div>
  );
};

export default StorageStateList;
