"use client";

import { useRef } from "react";
import { useAtom } from "jotai";

import { SidePanel } from "@/components/ui/SidePanel";
import {
  type CaptureLinkSource,
  insightsSheetAtom,
  type InsightsSheetTarget,
} from "@/app/lib/global-atoms/sharesAtoms";

import { commentsQueryKey, insightsQueryKey, linkSettingsQueryKey, reactionsQueryKey } from "./queryKeys";
import CaptureInsightsPanel from "./CaptureInsightsPanel";
import InsightsPanelFor from "./InsightsPanelFor";

/**
 * The console's Insights width. Wider than File Details' 305 and Manage
 * access's 360: it holds lists, charts, a row of numbers and up to five
 * tabs with their counts in one row.
 */
export const INSIGHTS_PANEL_WIDTH_PX = 440;
/** Where the width the owner dragged the panel to is kept. */
export const INSIGHTS_PANEL_WIDTH_KEY = "hippius:insights-panel-width";

export { insightsQueryKey, commentsQueryKey, reactionsQueryKey, linkSettingsQueryKey };
export { EXPORT_CSV_LABEL } from "./InsightsPanelHeader";
export { LINK_TURNED_OFF, LINK_TURNED_OFF_BODY, type NdaTabSlot } from "./InsightsPanelFor";
export {
  CREATE_LINK,
  LISTING_ERROR_BODY,
  LISTING_ERROR_TITLE,
  NO_LINK_PUBLIC,
  NO_LINK_TITLE,
  noLinkBody,
  REUSED,
  REUSED_COPIED,
  SWITCHES_NOT_SENT,
} from "./CaptureInsightsPanel";

/**
 * The owner's Insights for one link, opened from Shared Links, a row on the
 * Captures page or the capture card (`insightsSheetAtom`). A right-side
 * panel in the same slot as File Details and Manage access (`SidePanel`),
 * mounted once beside the page in `ResponsiveContent`, so it opens over
 * whatever page is showing. Every number, and whether it is locked, comes
 * from Rust.
 */
export default function ShareInsightsSheet() {
  const [target, setTarget] = useAtom(insightsSheetAtom);
  const onClose = () => setTarget(null);
  // The link "Create link" just made: its panel takes focus from the button
  // that is gone now, since the panel itself stays open.
  const created = useRef<string | null>(null);
  return (
    <SidePanel
      open={target !== null}
      onClose={onClose}
      width={INSIGHTS_PANEL_WIDTH_PX}
      resizable={{ storageKey: INSIGHTS_PANEL_WIDTH_KEY }}
      label={target ? `Insights for ${target.fileName}` : "Insights"}
      focusKey={target ? panelFocusKey(target) : undefined}
    >
      {target &&
        (target.shareToken !== null ? (
          <InsightsPanelFor
            key={target.shareToken}
            shareToken={target.shareToken}
            fileName={target.fileName}
            file={target.file}
            onClose={onClose}
            focusHeading={created.current === target.shareToken}
          />
        ) : (
          // Keyed by the capture, so opening another one while a link is
          // being made starts a fresh panel instead of carrying the first
          // one's "Creating link…" over to it.
          <CaptureInsightsPanel
            key={panelFocusKey(target)}
            target={target}
            onClose={onClose}
            onLinkCreated={(capture, shareToken) => {
              // The link belongs to the capture it was made for: if the panel
              // has moved on to another capture meanwhile, it stays as it is.
              setTarget((prev) => {
                if (!prev || prev.shareToken !== null || !prev.capture || !sameCapture(prev.capture, capture)) return prev;
                created.current = shareToken;
                return { ...prev, shareToken };
              });
            }}
          />
        ))}
    </SidePanel>
  );
}

/**
 * What the panel is about, for `SidePanel`'s focus handling: the capture
 * when it was opened for one, so making its link (which gives the target a
 * token) does not count as opening the panel for something new.
 */
export function panelFocusKey(target: InsightsSheetTarget): string {
  return target.capture ? `capture:${target.capture.label}/${target.capture.relativePath}` : (target.shareToken ?? "");
}

/** Two captures are the same file: the same drive and drive-relative path. */
export function sameCapture(a: CaptureLinkSource, b: CaptureLinkSource): boolean {
  return a.label === b.label && a.relativePath === b.relativePath;
}
