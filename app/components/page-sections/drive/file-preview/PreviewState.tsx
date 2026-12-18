"use client";

import React from "react";
import { AlertCircle, Download, ExternalLink, FileQuestion, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { cn } from "@/lib/utils";

/**
 * The shared loading / empty / error / fallback states for every preview body.
 *
 * They live in one place so the viewer looks the same whichever renderer is
 * mounted: before this, each dialog drew its own spinner and its own error
 * card, and they disagreed on colour, size and wording.
 */

export function PreviewLoading({ title }: { title: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-drive-text"
    >
      <Loader2 className="size-6 animate-spin text-drive-accent-link" />
      <p className="text-sm">{title}</p>
    </div>
  );
}

export function PreviewEmpty({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-drive-text-muted">
      <FileQuestion className="size-7" />
      <p className="text-body-03 text-drive-text">
        {title}
      </p>
      {description ? <p className="max-w-md text-body-04 text-drive-text">{description}</p> : null}
    </div>
  );
}

/** The card of a preview that cannot be shown, in the viewer and over a player. */
export function PreviewCardState({
  icon,
  title,
  description,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  /** The buttons. */
  children: React.ReactNode;
}) {
  return (
    <div
      role="alert"
      className="mx-auto flex w-full max-w-[440px] flex-col items-center rounded-panel border border-drive-border bg-drive-overlay px-6 py-7 text-center font-geist"
    >
      <span
        aria-hidden
        className={cn(
          "mb-3 flex size-10 items-center justify-center rounded-full [&>svg]:size-5",
          icon ? "bg-drive-accent/10 text-drive-accent-link" : "bg-drive-danger-soft text-drive-danger",
        )}
      >
        {icon ?? <AlertCircle />}
      </span>
      <p className="text-body-02 text-drive-text">{title}</p>
      {description ? <p className="mt-1 text-body-03 text-drive-text-muted">{description}</p> : null}
      <div className="mt-5 flex flex-wrap justify-center gap-2.5">{children}</div>
    </div>
  );
}

/**
 * The one error surface for a preview that cannot be shown, always carrying
 * the download escape hatch.
 *
 * Used for four causes that are indistinguishable to the user and want the
 * same affordance: the format has no renderer, the file is over its byte cap,
 * the bytes could not be read, or the renderer rejected the file as corrupt.
 * `onOpenExternally` is added only where a system viewer genuinely helps (the
 * Linux PDF and video paths). `openExternallyPending` shows that button
 * disabled while a cloud-only file is still being fetched for it.
 */
export function PreviewFallback({
  title,
  description,
  file,
  handleFileDownload,
  onOpenExternally,
  openExternallyLabel = "Open with system viewer",
  openExternallyPending = false,
  icon,
}: {
  title: string;
  description?: string;
  file: FormattedUserFile;
  handleFileDownload: (file: FormattedUserFile, polkadotAddress: string) => void;
  onOpenExternally?: () => void;
  openExternallyLabel?: string;
  openExternallyPending?: boolean;
  icon?: React.ReactNode;
}) {
  const offersExternal = Boolean(onOpenExternally) || openExternallyPending;
  const { polkadotAddress } = useWalletAuth();

  return (
    <PreviewCardState icon={icon} title={title} description={description}>
      {offersExternal ? (
        <Button
          type="button"
          variant="primary"
          size="compact"
          onClick={onOpenExternally}
          disabled={!onOpenExternally}
          loading={openExternallyPending}
        >
          {onOpenExternally ? <ExternalLink aria-hidden className="size-4" /> : null}
          {openExternallyLabel}
        </Button>
      ) : null}
      <Button
        type="button"
        variant={offersExternal ? "secondary" : "primary"}
        size="compact"
        onClick={() => handleFileDownload(file, polkadotAddress ?? "")}
      >
        <Download aria-hidden className="size-4" />
        Download
      </Button>
    </PreviewCardState>
  );
}

/**
 * In-pane error for a renderer that loaded but could not display the file.
 * Unlike `PreviewFallback` this has no actions — the viewer's own toolbar
 * still offers Download — so it is used where the pane is one of several
 * (a single unreadable sheet, a slide that failed to paint).
 */
export function PreviewError({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div
      role="alert"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-drive-text-muted"
    >
      <AlertCircle className="size-7 text-drive-danger" />
      <p className="text-body-03 text-drive-text">
        {title}
      </p>
      {description ? <p className="max-w-md text-body-04 text-drive-text">{description}</p> : null}
    </div>
  );
}
