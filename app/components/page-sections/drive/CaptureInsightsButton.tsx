// The Insights button on a row of the Captures page: a small bordered button
// with the chart icon beside the row's link badge that opens the Insights
// sheet for that capture's newest link. Every screenshot and recording has
// one; a capture with no link yet gets a quieter one that opens the sheet's
// "Create link" step. Renders nothing off the Captures page, for a folder or
// another kind of file, or on a server without Insights
// (`useCaptureInsightsShare`). On the free plan the sheet itself shows the
// upgrade prompt.

"use client";

import { FC } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue, useSetAtom } from "jotai";
import { BarChart3 } from "lucide-react";

import {
  insightsSheetAtom,
  shareInsightsEnabledAtom,
  type CaptureLinkSource,
  shareInsightsSeenEnabledAtom,
  shareListingCountsEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { CAPTURES_ROUTE } from "@/app/lib/routes";
import { getLinkSettings } from "@/app/lib/tauri/shareInsights";
import type { ShareSummary } from "@/app/lib/tauri/shares";
import { linkSettingsQueryKey } from "@/components/page-sections/shares/insights/queryKeys";
import { cn } from "@/lib/utils";
import { useDriveRoute } from "./driveRoute";
import { captureLinkSource, useCaptureInsightsShare, VIEW_INSIGHTS_LABEL } from "./useCaptureInsightsItem";

export { VIEW_INSIGHTS_LABEL };

/** The tooltip on the button of a capture that has no link yet. */
export const NO_LINK_TOOLTIP = "No link yet. Open to create one and see insights.";

/** What the button says, and whether it reads as off. */
export interface InsightsButtonView {
  label: string;
  off: boolean;
  /** Something happened since the owner last opened this link's Insights. */
  newSinceSeen: boolean;
}

/**
 * The button's words from what is known about the link. Per-link counts and
 * last-seen come from the share listing only once the server has them
 * (`share_listing_counts`, `share_insights_seen`, hcfs #805); until then it
 * says "Insights", or "Insights off" when this link is known not to count
 * views. Insights are never fetched per row to make up a count.
 */
export function insightsButtonView(
  share: Pick<ShareSummary, "views" | "insightsOn" | "newSinceSeen">,
  {
    listingCounts,
    insightsSeen,
    insightsOff,
  }: {
    listingCounts: boolean;
    insightsSeen: boolean;
    /** The link's switch as the sheet last read it, when it has. */
    insightsOff: boolean;
  },
): InsightsButtonView {
  const off = insightsOff || (listingCounts && share.insightsOn === false);
  const views = listingCounts && !off && typeof share.views === "number" ? share.views : null;
  return {
    label: off ? "Insights off" : views !== null ? `${views} ${views === 1 ? "view" : "views"}` : "Insights",
    off,
    newSinceSeen: insightsSeen && !off && share.newSinceSeen === true,
  };
}

interface CaptureInsightsButtonProps {
  label: string | null | undefined;
  /** The row's drive-relative path: the same key its link badge looks up. */
  actualName: string | null | undefined;
  /** What the sheet's header calls the capture. */
  fileName: string;
  /** The row's file, for the sheet's thumbnail. */
  file?: FormattedUserFile;
  className?: string;
  /**
   * Drop the words for the icon alone when the row's name cell (the nearest
   * `@container`) is narrow, so a long name is not crushed. The name stays in
   * the accessible name and the tooltip.
   */
  collapsible?: boolean;
  /** `icon`: the chart alone in a 24px button, its words in the tooltip and the name (`CaptureLinkActions`). */
  variant?: InsightsButtonVariant;
}

/** `pill`: the bordered button with its words (Shared Links). `icon`: the chart alone. */
export type InsightsButtonVariant = "pill" | "icon";

/**
 * Off the Captures page, or on a server without Insights, nothing is looked
 * up at all: every row of every drive renders this.
 */
const CaptureInsightsButton: FC<CaptureInsightsButtonProps> = (props) => {
  const { basePath } = useDriveRoute();
  const enabled = useAtomValue(shareInsightsEnabledAtom);
  if (basePath !== CAPTURES_ROUTE || !enabled) return null;
  return <InsightsButtonForLink {...props} />;
};

const InsightsButtonForLink: FC<CaptureInsightsButtonProps> = ({ label, actualName, fileName, file, className, collapsible, variant }) => {
  const shareFor = useCaptureInsightsShare();
  const { offered, share } = shareFor(label, actualName, false, file?.size);
  if (!offered) return null;
  const capture =
    label && actualName
      ? file
        ? captureLinkSource({ ...file, label }, actualName)
        : { label, relativePath: actualName }
      : undefined;
  return (
    <InsightsButton
      share={share}
      capture={capture}
      fileName={fileName}
      file={file}
      className={className}
      collapsible={collapsible}
      variant={variant}
    />
  );
};

/**
 * The button for a capture's newest link, or for a capture with none yet
 * (`share` null), which opens the sheet's "Create link" step (exported for
 * its tests).
 */
export const InsightsButton: FC<{
  share: Pick<ShareSummary, "shareToken" | "views" | "insightsOn" | "newSinceSeen"> | null;
  capture?: CaptureLinkSource;
  fileName: string;
  file?: FormattedUserFile;
  className?: string;
  collapsible?: boolean;
  /**
   * Opens something other than the file link's sheet (a folder link's
   * panel on Shared Links). Its link then has no cached settings to read.
   */
  onOpen?: () => void;
  /** Off where a Views column already says it: the button keeps "Insights". */
  showCount?: boolean;
  variant?: InsightsButtonVariant;
}> = ({ share, capture, fileName, file, className, collapsible = false, onOpen, showCount = true, variant = "pill" }) => {
  const icon = variant === "icon";
  const open = useSetAtom(insightsSheetAtom);
  const listingCounts = useAtomValue(shareListingCountsEnabledAtom);
  const insightsSeen = useAtomValue(shareInsightsSeenEnabledAtom);
  const shareToken = onOpen ? null : (share?.shareToken ?? null);
  // The switch as the sheet (or the share dialog) last read it. Never
  // fetched from here: the listing does not carry it, and one request per
  // row is what this must not do.
  const cached = useQuery({
    queryKey: linkSettingsQueryKey(shareToken ?? ""),
    queryFn: () => getLinkSettings(shareToken ?? ""),
    enabled: false,
  });
  const insightsOff = share !== null && cached.data?.offered.insights === true && cached.data.on.insights === false;
  // The listing's own switch counts too, where the row has it (Shared Links
  // reads it with the link activity).
  const shown: InsightsButtonView = share
    ? insightsButtonView(share, { listingCounts, insightsSeen, insightsOff: insightsOff || share.insightsOn === false })
    : { label: "Insights", off: false, newSinceSeen: false };
  const view: InsightsButtonView = !showCount && !shown.off ? { ...shown, label: "Insights" } : shown;
  const noLink = share === null && !onOpen;

  // The row's own click opens the file, so this stops it from getting there.
  // preventDefault guards against sitting inside the row's preview button.
  const activate = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (onOpen) onOpen();
    else open({ shareToken, fileName, file, ...(capture ? { capture } : {}) });
  };

  // The icon has no words, so its tooltip carries the count the pill shows.
  const tooltip = noLink
    ? NO_LINK_TOOLTIP
    : view.off
      ? "Insights are off for this link"
      : icon && view.label !== "Insights"
        ? `${view.label}. ${VIEW_INSIGHTS_LABEL}`
        : VIEW_INSIGHTS_LABEL;
  // The visible words lead the name, so a voice user can say what they see.
  // The icon names its file too: a list has one on every row.
  const lead = view.off ? `${view.label}, view insights` : view.label === "Insights" ? VIEW_INSIGHTS_LABEL : `${view.label}, view insights`;
  const name = [
    icon ? `${lead} for ${fileName}` : lead,
    noLink ? "no link yet" : null,
    view.newSinceSeen ? "new since you last looked" : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          {/* role=button rather than a <button>: the row's preview trigger is
              itself a button, and a nested one breaks hydration. Enter and
              Space work as on a native button. */}
          <span
            role="button"
            tabIndex={0}
            aria-label={name}
            data-testid="capture-insights-button"
            data-off={view.off ? "true" : undefined}
            data-no-link={noLink ? "true" : undefined}
            onClick={activate}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") activate(e);
            }}
            className={cn(
              icon
                ? // The chart alone, in the same 24px ghost button as the
                  // link beside it (`CaptureLinkActions`).
                  CAPTURE_ICON_BUTTON
                : [
                    // The web console's row pill, to the pixel: height, radius,
                    // padding, type and focus ring, so the two apps read as one.
                    "relative inline-flex h-[30px] flex-shrink-0 cursor-pointer items-center gap-[7px] whitespace-nowrap rounded-[8px] border",
                    "text-[12.5px] font-semibold tabular-nums transition-colors",
                    collapsible
                      ? "w-[30px] justify-center px-0 @[26rem]:w-auto @[26rem]:justify-start @[26rem]:pl-2 @[26rem]:pr-2.5"
                      : "pl-2 pr-2.5",
                    "border-drive-border bg-drive-surface text-drive-text hover:bg-drive-row-active",
                    view.off &&
                      "border-dashed border-drive-border-strong font-medium text-drive-text-muted",
                    // No link yet: the same pill, quieter, so the rows that have
                    // numbers to show still stand out.
                    noLink && "font-medium text-drive-text-muted",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
                  ],
              className,
            )}
          >
            <BarChart3
              className={cn(
                icon ? "size-4 shrink-0" : "size-[15px] shrink-0",
                view.off || noLink ? "text-drive-text-muted" : "text-drive-accent-link",
              )}
              aria-hidden
            />
            {icon ? null : (
              <span aria-hidden className={cn(collapsible && "hidden @[26rem]:inline")}>
                {view.label}
              </span>
            )}
            {view.newSinceSeen && (
              <span
                aria-hidden
                data-testid="insights-new-dot"
                className={cn(
                  "absolute rounded-full bg-drive-accent ring-2 ring-drive-surface",
                  icon ? "right-0.5 top-0.5 size-[7px]" : "-right-[3px] -top-[3px] size-[9px]",
                )}
              />
            )}
          </span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            sideOffset={4}
            // The link badge's tooltip treatment, so the two read as a pair.
            className={cn(
              "z-50 rounded-lg border border-drive-border bg-drive-overlay px-3 py-2 text-xs font-medium text-drive-text-muted shadow-popover",
            )}
          >
            {tooltip}
            <Tooltip.Arrow className="fill-drive-overlay" />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
};

/**
 * The 24px ghost button a capture's link and Insights icons share: no fill
 * until hovered, a ring for the keyboard, and room for the 16px icon.
 */
export const CAPTURE_ICON_BUTTON =
  "relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent";

export default CaptureInsightsButton;
