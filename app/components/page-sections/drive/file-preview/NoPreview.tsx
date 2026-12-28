"use client";

import React from "react";
import { toast } from "sonner";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { tauriErrorMessage } from "@/app/lib/utils/dispatchTauriError";
import { isLegacyOfficeFilename, opensInItsOwnApp } from "@/app/lib/utils/filePreviewType";
import { revealMenuLabel } from "@/app/lib/utils/isMacPlatform";
import { revealFile } from "@/app/lib/utils/revealFile";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";

import { openInDefaultApp } from "./previewBytes";
import PreviewSurface from "./PreviewSurface";
import { PreviewFallback } from "./PreviewState";

/**
 * What the viewer shows for a file it has no preview for: Open when the file
 * is on this computer, and Download. A file that could run something when it
 * is opened (a script, an installer, a type not known here) is shown in its
 * folder instead, since a shared drive can hold other people's files.
 */
export default function NoPreview({
  file,
  handleFileDownload,
}: {
  file: FormattedUserFile;
  handleFileDownload: (file: FormattedUserFile, polkadotAddress: string) => void;
}) {
  const { polkadotAddress } = useWalletAuth();
  const source = isCloudOnlyRow(file) ? undefined : file.source;
  const opens = opensInItsOwnApp(file.name);
  const legacyOffice = isLegacyOfficeFilename(file.name);

  const open = async (path: string) => {
    try {
      if (opens) await openInDefaultApp(path);
      else
        await revealFile({
          sourcePath: path,
          label: file.label,
          accountId: polkadotAddress ?? undefined,
          fileName: file.actualFileName || file.name,
        });
    } catch (error) {
      toast.error(tauriErrorMessage(error));
    }
  };

  return (
    <PreviewSurface className="items-center justify-center">
      <PreviewFallback
        title={legacyOffice ? "This older Office format can't be previewed" : "This file can't be previewed"}
        description={
          legacyOffice
            ? "Saving it as .docx, .xlsx or .pptx makes it previewable here."
            : source
              ? undefined
              : "Download it to open it in an app that supports this format."
        }
        file={file}
        handleFileDownload={handleFileDownload}
        onOpenExternally={source ? () => void open(source) : undefined}
        openExternallyLabel={opens ? "Open" : revealMenuLabel()}
      />
    </PreviewSurface>
  );
}
