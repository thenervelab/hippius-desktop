"use client";

import type { ReactNode } from "react";

import InfoTooltip from "@/components/ui/info-tooltip";

import SharedSectionTabs, { type SharedSectionTab } from "./SharedSectionTabs";
import { SHARED_DRIVES_DOCS_URL } from "./sharedDrivesCopy";

/** The section name, as the sidebar and the top bar say it. */
export const SHARED_TITLE = "Shared";

/**
 * The head of either Shared page, one line: the two tabs, and the page's
 * action on the right. The top bar names the section, so it is not written
 * again here; a list's own controls are on its panel.
 */
export function SharedPageHead({
  tab,
  actions,
}: {
  tab: SharedSectionTab;
  /** The page's main action, such as "Share a drive". */
  actions?: ReactNode;
}) {
  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-3">
      <h1 className="sr-only">{SHARED_TITLE}</h1>
      <SharedSectionTabs current={tab} />
      <InfoTooltip
        ariaLabel="About shared drives and links"
        align="start"
        contentClassName="max-w-[280px]"
        learnMoreUrl={SHARED_DRIVES_DOCS_URL}
      >
        Drives you shared, drives shared with you, and the links you made to files and folders.
      </InfoTooltip>
      {actions && <div className="ml-auto flex items-center">{actions}</div>}
    </div>
  );
}

/** The head with the list under it. */
export default function SharedPageFrame({
  children,
  ...head
}: Parameters<typeof SharedPageHead>[0] & { children: ReactNode }) {
  return (
    <>
      <SharedPageHead {...head} />
      <div className="w-full px-3 pb-6">{children}</div>
    </>
  );
}
