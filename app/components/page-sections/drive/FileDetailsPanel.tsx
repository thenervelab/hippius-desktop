"use client";

import React, { useCallback } from "react";
import { useAtom, useAtomValue } from "jotai";
import { X, FolderOpen, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { openUrl } from "@tauri-apps/plugin-opener";

import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { cn } from "@/app/lib/utils";
import { CopyText, FormattedTimestamp, Icons } from "@/app/components/ui";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { formatBytesFromBigInt } from "@/lib/utils/formatBytes";
import { isKnownEmptyFolder } from "@/lib/utils/emptyFolder";
import { omitsBilledSize } from "@/lib/utils/syncStatusDisplay";
import { getFilePartsFromFileName } from "@/lib/utils/getFilePartsFromFileName";
import {
  getFileTypeFromExtension,
  getFileTypeDisplayLabel,
} from "@/lib/utils/getTileTypeFromExtension";
import { getFileIcon } from "@/app/lib/utils/fileTypeUtils";
import { revealFile } from "@/lib/utils/revealFile";
import { fileManagerLabel } from "@/lib/utils/isMacPlatform";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { arionContentHash, fileTrackerUrl } from "@/lib/utils/arionContentHash";
import { useDriveSharing } from "@/app/lib/hooks/useDriveSharing";
import { useSharedDriveMembership } from "@/app/lib/hooks/useSharedDriveRoles";
import UploaderCell from "@/app/components/page-sections/drive/files-table/UploaderCell";
import { SidePanel } from "@/app/components/ui/SidePanel";
import { useFilePartHashes } from "@/app/lib/hooks/useFilePartHashes";
import DetailCard from "./file-details/DetailCard";
import ArionHashInfo from "./file-details/ArionHashInfo";
import ArionHashParts, { HASH_LINK, shortHash } from "./file-details/ArionHashParts";
import { useFileSourceDetails } from "@/app/lib/hooks/useFileSourceDetails";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";

const PANEL_WIDTH_PX = 305;

// A capture or modification date from the file's upload origin, in Unix
// seconds Rust already checked are believable (1990 to a day from now). Not
// `FormattedTimestamp`, which dashes anything before 2000: a scan of a 1995
// photo is a real Date Taken.
const SourceDate: React.FC<{ seconds: number }> = ({ seconds }) => (
  <span>{formatDate(new Date(seconds * 1000))}</span>
);

interface PanelBodyProps {
  file: FormattedUserFile;
  onClose: () => void;
}

const PanelBody: React.FC<PanelBodyProps> = ({ file, onClose }) => {
  const { polkadotAddress } = useWalletAuth();
  const arionCid = arionContentHash(file);
  // A file over 8 MB is stored in parts, each with its own File Tracker
  // page; the listing carries only the first, so the rest are asked for.
  const { partHashes, loading: partsLoading } = useFilePartHashes(file);
  const inParts = partHashes.length > 1;
  // Date Taken, Date Modified, Camera and Uploaded from: files only, and
  // only once Rust answers. The rows above them paint at once; a failed
  // lookup adds nothing.
  const source = useFileSourceDetails(polkadotAddress, file.isFolder ? null : file);
  // Attribution is only worth showing on a SHARED drive. On a solo drive
  // every file was uploaded by the reader, so the row would say nothing and
  // cost a line on every file they open.
  const { isShared: driveIsShared } = useDriveSharing(file.label);
  const { membership } = useSharedDriveMembership(file.label);
  // The drive as the lists name it; the label is internal ("default").
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const driveName =
    driveStatuses.get(file.label ?? "")?.folderName || membership?.displayLabel || file.label;
  // Member drive → owner from membership; own shared drive → the viewer.
  const driveOwnerSs58 =
    membership?.ownerSs58 ??
    (driveIsShared ? (polkadotAddress ?? undefined) : undefined);

  const { fileFormat } = getFilePartsFromFileName(file.name);
  const fileType = getFileTypeFromExtension(fileFormat || null);
  const { icon: TypeIcon, color } = getFileIcon(
    fileType ?? undefined,
    !!file.isFolder,
  );

  // An excluded/hidden row contributes nothing to the folder's billed
  // totals, so showing its bytes here would disagree with the header and
  // the table, which both render "—" for it.
  const fileSize = omitsBilledSize(file.syncStatus)
    ? "—"
    : file.size || isKnownEmptyFolder(file)
      ? formatBytesFromBigInt(BigInt(file.size ?? 0))
      : "—";

  const handleViewOnExplorer = async () => {
    try {
      if (!arionCid) return;
      await openUrl(fileTrackerUrl(arionCid));
    } catch (err) {
      console.error("Failed to open Explorer:", err);
    }
  };

  return (
    <div className="flex w-full flex-col gap-3 px-3 pb-3">
      <div className="flex items-center justify-between gap-2 px-1 pt-1">
        <p className="text-body-02 text-drive-text">
          {file.isFolder ? "Folder" : "File"} details
        </p>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-1 flex size-7 shrink-0 items-center justify-center rounded-md text-drive-text transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
        >
          <X className="size-5" strokeWidth={1.5} />
        </button>
      </div>

      <DetailCard label="Name" strong>
        {file.name}
      </DetailCard>

      <DetailCard label="Type">
        <div className="flex items-center gap-1.5">
          <TypeIcon className={cn("size-5 shrink-0", color)} />
          <span>
            {file.isFolder ? "Folder" : getFileTypeDisplayLabel(fileType)}
          </span>
        </div>
      </DetailCard>

      <DetailCard label="Date added">
        {file.createdAt === 0 ? (
          "—"
        ) : (
          <FormattedTimestamp timestamp={file.createdAt} className="text-body-03 text-drive-text-muted" />
        )}
      </DetailCard>

      {source?.takenAt != null && (
        <DetailCard label="Date taken">
          <SourceDate seconds={source.takenAt} />
        </DetailCard>
      )}

      {source?.modifiedAt != null && (
        <DetailCard label="Date modified">
          <SourceDate seconds={source.modifiedAt} />
        </DetailCard>
      )}

      <DetailCard label="Size">
        <div className="flex items-center gap-1.5">
          <Icons.File className="size-5 shrink-0 text-drive-text-muted" />
          <span>{fileSize}</span>
        </div>
      </DetailCard>

      {source?.camera && <DetailCard label="Camera">{source.camera}</DetailCard>}

      {source?.uploadedFrom && (
        <DetailCard label="Uploaded from">{source.uploadedFrom}</DetailCard>
      )}

      {driveIsShared && !file.isFolder && (
        // Who put this here. A shared drive has more than one possible
        // answer: same UploaderCell the table uses (You / Owner / name /
        // truncated ss58 / Not recorded).
        <DetailCard label="Added by">
          <UploaderCell
            uploadedBy={file.uploadedBy}
            uploadedByName={file.uploadedByName}
            uploadedByEmail={file.uploadedByEmail}
            sessionSs58={polkadotAddress ?? undefined}
            driveOwnerSs58={driveOwnerSs58}
          />
        </DetailCard>
      )}

      {file.label && (
        <DetailCard label="Drive">
          <div className="break-words">{driveName}</div>
          {/* Nothing on disk to reveal for a cloud-only row (remote-drive
              browsing, cloud search hits, pending downloads): hidden,
              matching the table/card/context-menu gating. */}
          {!isCloudOnlyRow(file) && (
            <button
              type="button"
              onClick={async () => {
                try {
                  await revealFile({
                    sourcePath: file.source,
                    label: file.label,
                    accountId: polkadotAddress ?? undefined,
                    fileName: file.actualFileName || file.name,
                    revealFolder: true,
                  });
                } catch (err) {
                  console.error("Failed to reveal in file manager:", err);
                  toast.error(tauriErrorMessage(err));
                }
              }}
              className="mt-1.5 flex w-fit cursor-pointer items-center gap-1 rounded text-body-03 text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none"
            >
              <FolderOpen className="size-4" />
              <span>Reveal in {fileManagerLabel()}</span>
            </button>
          )}
        </DetailCard>
      )}

      {!file.isFolder && (
        <DetailCard
          label={
            <>
              <span>{inParts ? "Arion Hashes" : "Arion Hash"}</span>
              {arionCid ? <ArionHashInfo inParts={inParts} /> : null}
            </>
          }
        >
          {arionCid && inParts ? (
            <ArionHashParts partHashes={partHashes} />
          ) : arionCid ? (
            <div className="flex flex-col gap-1.5">
              <CopyText
                text={arionCid}
                title="Copy Arion Hash"
                toastMessage="Arion Hash Copied Successfully!"
                className="w-full"
                buttonClass="-my-1 -mr-1 text-drive-icon hover:text-drive-text dark:text-drive-icon dark:hover:text-drive-text"
                copyIconClassName="size-[18px]"
              >
                <button
                  type="button"
                  onClick={handleViewOnExplorer}
                  title={arionCid}
                  aria-label="Open the Arion Hash on File Tracker"
                  className={cn("truncate font-mono text-body-03", HASH_LINK)}
                >
                  {shortHash(arionCid)}
                </button>
              </CopyText>

              {partsLoading ? (
                <span
                  aria-label="Loading the file's parts"
                  className="h-[14px] w-[120px] animate-pulse rounded bg-drive-row-active"
                />
              ) : null}

              <button
                type="button"
                onClick={handleViewOnExplorer}
                className="flex w-fit items-center gap-1 rounded text-body-03 text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none"
              >
                <span>View on File Tracker</span>
                <ArrowUpRight className="size-2.5" strokeWidth={2.25} />
              </button>
            </div>
          ) : (
            <span>Not yet synced</span>
          )}
        </DetailCard>
      )}
    </div>
  );
};

const FileDetailsPanel: React.FC = () => {
  const [file, setFile] = useAtom(fileDetailsPanelAtom);

  const onClose = useCallback(() => {
    setFile(null);
  }, [setFile]);

  // The shared side panel: inline beside the page from `xl` up (xl AND 2xl),
  // pinned to the window's height so it never scrolls with page content; a
  // slide-in sheet over the page below that.
  return (
    <SidePanel
      open={file !== null}
      onClose={onClose}
      width={PANEL_WIDTH_PX}
      label={`${file?.isFolder ? "Folder" : "File"} details`}
      sheetClassName="pt-4"
    >
      <div className="h-full overflow-y-auto">{file && <PanelBody file={file} onClose={onClose} />}</div>
    </SidePanel>
  );
};

export default FileDetailsPanel;
