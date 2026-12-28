import React from "react";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

import { Button } from "@/components/ui/button";
import { Download, ExternalLink } from "lucide-react";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { PreviewCardState } from "@/app/components/page-sections/drive/file-preview/PreviewState";
import { openInDefaultApp } from "@/app/components/page-sections/drive/file-preview/previewBytes";

interface VideoPlayerErrorProps {
  message: string;
  file?: FormattedUserFile;
  onReload?: () => void;
  handleFileDownload: (
    file: FormattedUserFile,
    polkadotAddress: string,
  ) => void;
}

/**
 * Try to open the file in the system's default video player (VLC, IINA, etc.)
 */
async function openInSystemPlayer(filePath: string) {
  try {
    await openInDefaultApp(filePath);
  } catch (err) {
    console.error("Failed to open in system player:", err);
  }
}

const VideoPlayerError: React.FC<VideoPlayerErrorProps> = ({
  message,
  file,
  onReload,
  handleFileDownload,
}) => {
  const { polkadotAddress } = useWalletAuth();

  // Check if this is a local file that can be opened with the system player
  const localPath = file?.source;
  const isLocalFile =
    localPath && (localPath.includes("/") || localPath.includes("\\"));

  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-drive-canvas p-6">
      <PreviewCardState
        title={message}
        description={
          isLocalFile ? "The file is on this computer, so your video player can open it." : undefined
        }
      >
        {/* The most useful answer for a format the app cannot play. */}
        {isLocalFile && (
          <Button type="button" variant="primary" size="compact" onClick={() => openInSystemPlayer(localPath)}>
            <ExternalLink aria-hidden className="size-4" />
            Open in your video player
          </Button>
        )}
        {onReload && (
          <Button type="button" variant="secondary" size="compact" onClick={onReload}>
            Try again
          </Button>
        )}
        {file && (
          <Button
            type="button"
            variant="secondary"
            size="compact"
            onClick={() => handleFileDownload(file, polkadotAddress ?? "")}
          >
            <Download aria-hidden className="size-4" />
            Download
          </Button>
        )}
      </PreviewCardState>
    </div>
  );
};

export default VideoPlayerError;
