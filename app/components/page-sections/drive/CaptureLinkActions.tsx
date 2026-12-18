// A capture's link and its Insights on the Captures page, as two icons in
// one place: at the end of the row's name cell in the list, under the name
// on a card. In the list each icon has a fixed 24px slot, so a capture with
// no link yet keeps its Insights icon in the same column as the rows that
// have one, and nothing in the row moves when a link is made. A card stands
// alone and is centred, so there an empty link slot is left out. The words the old pills
// carried ("Insights", "41 views", "Insights off") are in each icon's
// tooltip and accessible name.

"use client";

import type { FC } from "react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { CAPTURES_ROUTE } from "@/app/lib/routes";
import { cn } from "@/lib/utils";

import CaptureInsightsButton from "./CaptureInsightsButton";
import { useDriveRoute } from "./driveRoute";
import SharedLinkBadge from "./SharedLinkBadge";

/** Whether the list is the Captures page, where a file's link sits in `CaptureLinkActions`. */
export function useOnCapturesPage(): boolean {
  return useDriveRoute().basePath === CAPTURES_ROUTE;
}

const SLOT = "flex size-6 shrink-0 items-center justify-center";

const CaptureLinkActions: FC<{
  label: string | null | undefined;
  /** The file's drive-relative path: what both icons look its links up by. */
  actualName: string | null | undefined;
  /** What the icons' names and the Insights sheet call the file. */
  fileName: string;
  file?: FormattedUserFile;
  onManageShare?: (shareRowIds: string[]) => void;
  /** False on a card: no empty slot where there is no link. */
  fixedSlots?: boolean;
  className?: string;
}> = ({ label, actualName, fileName, file, onManageShare, fixedSlots = true, className }) => {
  const onCaptures = useOnCapturesPage();
  if (!onCaptures) return null;
  return (
    <div data-testid="capture-link-actions" className={cn("flex shrink-0 items-center gap-0.5", className)}>
      {fixedSlots ? <span className={SLOT}>{link(label, actualName, fileName, file, onManageShare)}</span> : link(label, actualName, fileName, file, onManageShare)}
      <span className={SLOT}>
        <CaptureInsightsButton variant="icon" label={label} actualName={actualName} fileName={fileName} file={file} />
      </span>
    </div>
  );
};

function link(
  label: string | null | undefined,
  actualName: string | null | undefined,
  fileName: string,
  file: FormattedUserFile | undefined,
  onManageShare: ((shareRowIds: string[]) => void) | undefined,
) {
  return (
    <SharedLinkBadge
      variant="icon"
      label={label}
      actualName={actualName}
      onManageShare={onManageShare}
      fileSize={file?.size}
      itemName={fileName}
    />
  );
}

export default CaptureLinkActions;
