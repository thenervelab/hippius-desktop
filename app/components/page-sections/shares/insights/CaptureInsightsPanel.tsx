"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { CaptureLinkSource, InsightsSheetTarget } from "@/app/lib/global-atoms/sharesAtoms";
import { SHARES_QUERY_KEY } from "@/app/lib/hooks/useSharedFiles";
import { createCaptureLink } from "@/app/lib/tauri/shares";
import { newestShare, useCaptureShares } from "@/components/page-sections/drive/useCaptureInsightsItem";
import { getInsightsPanelLinkDefault, type LinkSettingsDefault } from "@/app/lib/tauri/shareInsights";
import { errorMessage } from "@/app/lib/utils/errorUtils";

import type { DriveLocation } from "./panelLinkMedia";
import EmptyBlock from "./EmptyBlock";
import InsightsPanelFor from "./InsightsPanelFor";
import { BODY, PanelHeader } from "./InsightsPanelHeader";
import InsightsSkeleton from "./InsightsSkeleton";

/** After Create link, when the new link's switches could not be turned on. */
export const SWITCHES_NOT_SENT =
  "The link was made, but its Insights, comments and reactions couldn't be turned on. Turn them on in Link settings.";

/** The no-link step's words. */
export const NO_LINK_TITLE = "No link yet";
export const CREATE_LINK = "Create link";
/** Said with every no-link step: what kind of link Create link makes. */
export const NO_LINK_PUBLIC = "Anyone with the link can open it, and it keeps working until you turn it off.";
/**
 * What Create link would give this file, from Rust's answer
 * (`insights_panel_link_default`: the plan, the server, and for a capture
 * Settings' "Track views, comments and reactions"), or `null` before it
 * answers. A screenshot or recording is "this capture"; anything else, and
 * anything before Rust answers, is "this file".
 */
export function noLinkBody(
  defaults: (Pick<LinkSettingsDefault, "offered" | "on" | "switchesInPlan"> & { isCapture?: boolean }) | null,
): string {
  const noun = defaults?.isCapture === false || !defaults ? "file" : "capture";
  let first = `Create a link to share this ${noun}.`;
  if (defaults?.on.insights) {
    first = defaults.on.comments
      ? `Create a link to see how many people view this ${noun}, and their comments and reactions, here.`
      : `Create a link to see how many people view this ${noun} here.`;
  } else if (defaults?.switchesInPlan === false && defaults.offered.insights) {
    first = `Create a link to share this ${noun}. Counting views, comments and reactions comes with paid Drive plans.`;
  } else if (defaults?.switchesInPlan === true && defaults.offered.insights && defaults.isCapture !== false) {
    first = `Create a link to share this ${noun}. It won't count views, comments or reactions: that's turned off in Settings, Screenshots & Recording.`;
  }
  return `${first} ${NO_LINK_PUBLIC}`;
}

/** Create link found the file's own link and gave that one again. */
export const REUSED_COPIED = "This file already had a link. It's copied.";
export const REUSED = "This file already had a link.";

/** The file's links could not be read: say so, and offer to try again. */
export const LISTING_ERROR_TITLE = "Couldn't check for a link";
export const LISTING_ERROR_BODY = "Hippius couldn't load this file's links, so it can't tell yet whether it already has one.";

/**
 * A capture opened before a link was known (a Captures row with none, or
 * the tray): its newest link from the share listing already loaded, else
 * the "Create link" step. Nothing is fetched per capture to find it.
 */
export default function CaptureInsightsPanel({
  target,
  onClose,
  onLinkCreated,
}: {
  target: InsightsSheetTarget;
  onClose: () => void;
  onLinkCreated: (capture: CaptureLinkSource, shareToken: string) => void;
}) {
  const { sharesFor, isLoading, isError, refetch } = useCaptureShares();
  const capture = target.capture;
  const share = capture ? newestShare(sharesFor(capture.label, capture.relativePath, target.file?.size)) : null;
  if (!share && isError) {
    // Not "No link yet": the capture may well have one. Offering Create
    // link here is how it ended up with a second one.
    return <ListingErrorPanel target={target} onClose={onClose} onRetry={refetch} />;
  }
  if (share) {
    return (
      <InsightsPanelFor
        key={share.shareToken}
        shareToken={share.shareToken}
        fileName={target.fileName}
        file={target.file}
        onClose={onClose}
      />
    );
  }
  return (
    <NoLinkPanel
      target={target}
      listingLoading={isLoading}
      onClose={onClose}
      onLinkCreated={onLinkCreated}
    />
  );
}

export function ListingErrorPanel({ target, onClose, onRetry }: { target: InsightsSheetTarget; onClose: () => void; onRetry: () => void }) {
  return (
    <div className="relative flex h-full min-h-0 flex-col font-geist" data-testid="insights-panel-listing-error">
      <PanelHeader
        file={target.file}
        fileName={target.fileName}
        location={captureLocation(target)}
        subtitle={null}
        onClose={onClose}
      />
      <div className={BODY}>
        <div role="alert">
          <EmptyBlock
            icon={<Link2 className="size-[18px]" />}
            title={LISTING_ERROR_TITLE}
            body={LISTING_ERROR_BODY}
            action={
              <Button variant="defaultStable" size="sm" className="mt-3" onClick={onRetry}>
                Try again
              </Button>
            }
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The panel for a capture with no link: what Insights need, and "Create
 * link". Nothing is made until the button is pressed; Rust makes the link
 * the tray's Copy link way, with its switches on where the plan includes
 * them, and the panel then shows that link's Insights.
 */
export function NoLinkPanel({
  target,
  listingLoading,
  onClose,
  onLinkCreated,
}: {
  target: InsightsSheetTarget;
  listingLoading: boolean;
  onClose: () => void;
  onLinkCreated: (capture: CaptureLinkSource, shareToken: string) => void;
}) {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const capture = target.capture;
  // What a new link for this file would get, so the words promise only
  // that. Rust decides it; a failed read just keeps the plain wording.
  const defaults = useQuery({
    queryKey: ["insights-panel-link-defaults", capture?.label ?? null, target.fileName],
    queryFn: () => getInsightsPanelLinkDefault(capture?.label ?? "", target.fileName),
    enabled: Boolean(capture),
    retry: false,
  });

  const create = async () => {
    if (!capture || creating) return;
    setCreating(true);
    setError(null);
    try {
      const link = await createCaptureLink(capture.label, capture.relativePath, capture.fileId, capture.size);
      // The row's link badge and Insights button, and Shared Links, read the
      // listing: ask it again so they show the new link.
      void queryClient.invalidateQueries({ queryKey: [SHARES_QUERY_KEY] });
      if (link.reused) toast.success(link.copied ? REUSED_COPIED : REUSED);
      else toast.success(link.copied ? "Link created and copied" : "Link created");
      // Said, not left to be found: the switches it asked for are off.
      if (link.switchesNotSent) toast.error(SWITCHES_NOT_SENT);
      onLinkCreated(capture, link.shareToken);
    } catch (e) {
      setError(errorMessage(e));
      setCreating(false);
    }
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col font-geist" data-testid="insights-panel-no-link">
      <PanelHeader
        file={target.file}
        fileName={target.fileName}
        location={captureLocation(target)}
        subtitle={listingLoading ? null : NO_LINK_TITLE}
        onClose={onClose}
      />
      <div className={BODY}>
        {listingLoading ? (
          <InsightsSkeleton />
        ) : (
          <EmptyBlock
            icon={<Link2 className="size-[18px]" />}
            title={NO_LINK_TITLE}
            body={noLinkBody(defaults.data ?? null)}
            action={
              capture ? (
                <div className="mt-3 flex flex-col items-start gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    className="gap-1.5"
                    disabled={creating}
                    aria-busy={creating || undefined}
                    onClick={() => void create()}
                  >
                    <Link2 className="size-3.5" aria-hidden />
                    {creating ? "Creating link…" : CREATE_LINK}
                  </Button>
                  {error && (
                    <p role="alert" className="text-xs leading-[1.45] text-error-50 dark:text-error-70">
                      {error}
                    </p>
                  )}
                </div>
              ) : null
            }
          />
        )}
      </div>
    </div>
  );
}

/** Where a capture the panel was opened for lives, for its preview. */
export function captureLocation(target: InsightsSheetTarget): DriveLocation | null {
  return target.capture ? { label: target.capture.label, relativePath: target.capture.relativePath } : null;
}
