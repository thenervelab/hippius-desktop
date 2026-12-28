"use client";

import React from "react";
import { useAtom, useAtomValue } from "jotai";
import { FolderOpen, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { openUrl } from "@tauri-apps/plugin-opener";

import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { cn } from "@/app/lib/utils";
import { CopyText, FormattedTimestamp, Icons } from "@/app/components/ui";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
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
import { sizeText } from "@/app/components/page-sections/drive/files-table/rowCells";
import Dialog from "@/app/components/ui/Dialog";
import { useFilePartHashes } from "@/app/lib/hooks/useFilePartHashes";
import DetailCard from "./file-details/DetailCard";
import ArionHashInfo from "./file-details/ArionHashInfo";
import ArionHashParts, { HASH_LINK, shortHash } from "./file-details/ArionHashParts";
import { useFileSourceDetails } from "@/app/lib/hooks/useFileSourceDetails";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";

// A capture or modification date from the file's upload origin, in Unix
// seconds Rust already checked are believable (1990 to a day from now). Not
// `FormattedTimestamp`, which dashes anything before 2000: a scan of a 1995
// photo is a real Date Taken.
const SourceDate: React.FC<{ seconds: number }> = ({ seconds }) => (
  <span>{formatDate(new Date(seconds * 1000))}</span>
);

const Details: React.FC<{ file: FormattedUserFile }> = ({ file }) => {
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

  const handleViewOnExplorer = async () => {
    try {
      if (!arionCid) return;
      await openUrl(fileTrackerUrl(arionCid));
    } catch (err) {
      console.error("Failed to open Explorer:", err);
    }
  };

  return (
    <>
      <DetailCard label={file.isFolder ? "Folder name" : "File name"} strong>
        {file.name}
      </DetailCard>

      <DetailCard label={file.isFolder ? "Type" : "File type"}>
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

      <DetailCard label={file.isFolder ? "Size" : "File size"}>
        <div className="flex items-center gap-1.5">
          <Icons.File className="size-5 shrink-0 text-drive-text-muted" />
          <span>{sizeText(file)}</span>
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
                  className={cn("truncate text-body-03", HASH_LINK)}
                >
                  {shortHash(arionCid, 12)}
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
    </>
  );
};

/**
 * What is known about a file or folder, as the design's dialog. Opened by
 * setting `fileDetailsPanelAtom`; mounted once, for every page.
 */
export default function FileDetailsDialog() {
  const [file, setFile] = useAtom(fileDetailsPanelAtom);
  return (
    <Dialog
      header="band"
      size="panel"
      open={file !== null}
      onClose={() => setFile(null)}
      title={file?.isFolder ? "Folder details" : "File details"}
    >
      {file && <Details file={file} />}
    </Dialog>
  );
}
