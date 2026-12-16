"use client";

import type { ReactNode } from "react";

import InfoTooltip from "@/components/ui/info-tooltip";

import SharedSectionTabs, { type SharedSectionTab } from "./SharedSectionTabs";
import { SHARED_DRIVES_DOCS_URL } from "./sharedDrivesCopy";

/** The section name, as the sidebar and the top bar say it. */
export const SHARED_TITLE = "Shared";

/**
 * The Shared page around either of its lists, as on the Drive web app: the
 * title with the page's action, then the two tabs with the list's own
 * controls on the right, then the list.
 */
export default function SharedPageFrame({
  tab,
  actions,
  controls,
  children,
}: {
  tab: SharedSectionTab;
  /** At the right of the title, such as "Share a drive". */
  actions?: ReactNode;
  /** At the right of the tabs: a filter, totals, refresh. */
  controls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full flex-col px-3 pb-6">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 py-2 pl-1">
        <div className="flex items-center gap-2">
          <h1 className="text-title text-drive-text">{SHARED_TITLE}</h1>
          <InfoTooltip
            ariaLabel="About shared drives and links"
            align="start"
            contentClassName="max-w-[280px]"
            learnMoreUrl={SHARED_DRIVES_DOCS_URL}
          >
            Drives you shared, drives shared with you, and the links you made to files and folders.
          </InfoTooltip>
        </div>
        {actions}
      </div>
      <div className="mb-3 mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <SharedSectionTabs current={tab} />
        {controls ? (
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">{controls}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
