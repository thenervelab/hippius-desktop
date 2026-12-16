"use client";

import { type ReactNode, useState } from "react";
import { Download, X } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useIsOnline } from "@/app/lib/hooks/useIsOnline";

import { useAppLocked } from "./PanelLink";
import { MediaPreview, usePanelMedia } from "./PanelMedia";
import type { DriveLocation } from "./panelLinkMedia";
import { saveInsightsCsv } from "./exportCsv";
import { actionErrorLine } from "./insightsView";
import { ICON_BUTTON, MUTED, STRONG } from "./panelStyles";

/** The panel's header: 24px sides, the sections under it 20px apart. */
export const HEADER = "shrink-0 px-6 pt-5";

/** A body below the header that scrolls: the panel's 24px sides. */
export const BODY = "min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-5";

/**
 * The header's top row: the file's name (up to two lines), its line under
 * it, then the Link settings gear (when there is one) and Close.
 */
export function TitleRow({
  fileName,
  subtitle,
  onClose,
  titleId,
  settings,
  autofocus = true,
}: {
  fileName: string;
  subtitle: ReactNode;
  onClose: () => void;
  titleId?: string;
  settings?: ReactNode;
  /** Where the panel puts focus as it opens: not while Link settings is over it. */
  autofocus?: boolean;
}) {
  return (
    <div className="flex items-start gap-1">
      <div className="min-w-0 flex-1 pr-1">
        <h2
          id={titleId}
          tabIndex={-1}
          data-panel-autofocus={autofocus || undefined}
          title={fileName}
          className={cn(
            "line-clamp-2 break-words text-[16px] font-semibold leading-[22px] tracking-[-0.2px] outline-none",
            STRONG,
          )}
        >
          <span className="sr-only">Insights for </span>
          {fileName}
        </h2>
        {subtitle ? (
          <p className={cn("mt-1 text-[13px] leading-[18px]", MUTED)} data-testid="insights-subtitle">
            {subtitle}
          </p>
        ) : null}
      </div>
      {settings}
      <button type="button" aria-label="Close" onClick={onClose} className={ICON_BUTTON}>
        <X className="size-4" />
      </button>
    </div>
  );
}

/**
 * The no-link panel's header: the capture's name, a line under it, Close,
 * and the capture's preview under them.
 */
export function PanelHeader({
  file,
  fileName,
  location,
  subtitle,
  onClose,
}: {
  file?: FormattedUserFile;
  fileName: string;
  location: DriveLocation | null;
  subtitle: string | null;
  onClose: () => void;
}) {
  const unlocked = !useAppLocked();
  const { media, source } = usePanelMedia({ file, fileName, location, unlocked });
  return (
    <header className={HEADER}>
      {source}
      <TitleRow fileName={fileName} subtitle={subtitle} onClose={onClose} />
      {media.status !== "none" && (
        <div className="mt-4">
          <MediaPreview media={media} fileName={fileName} />
        </div>
      )}
    </header>
  );
}

/** What the header's download button is called, the console's words. */
export const EXPORT_CSV_LABEL = "Export CSV";

/**
 * Export CSV, beside the gear, as on the console: saves the link's viewers
 * as a CSV file where the owner chooses. Drawn only while there are viewers
 * to list (the free plan locks the list, and an empty file says nothing).
 */
export function ExportCsvButton({ shareToken, fileName }: { shareToken: string; fileName: string }) {
  const online = useIsOnline();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      aria-label={EXPORT_CSV_LABEL}
      title={EXPORT_CSV_LABEL}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        saveInsightsCsv(shareToken, fileName)
          .then((outcome) => {
            if (outcome === "saved") toast.success("Activity saved as CSV");
          })
          .catch((err: unknown) => toast.error(actionErrorLine("export the activity", err, online)))
          .finally(() => setBusy(false));
      }}
      className={cn(ICON_BUTTON, "disabled:opacity-50")}
    >
      <Download className="size-4" aria-hidden />
    </button>
  );
}
