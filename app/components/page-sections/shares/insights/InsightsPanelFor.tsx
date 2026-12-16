"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link2, Settings } from "lucide-react";

import TabPanel from "@/components/ui/tabs/TabPanel";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

import { CommentsTab } from "./CommentThreads";
import { LinkField, ListingKeeper } from "./PanelLink";
import { MediaPreview } from "./PanelMedia";
import { FileLinkSettings } from "./LinkSettings";
import { LINK_SETTINGS, LinkSettingsView, PanelViews, SETTINGS_TRIGGER_ATTR } from "./LinkSettingsView";
import { fileLinkViewKey, useLinkSettingsView } from "./linkSettingsViewState";
import { type InsightsTabItem, InsightsTabs } from "./InsightsTabs";
import { NdaTab } from "./NdaTab";
import { PeopleTab } from "./PeopleTab";
import { defaultInsightsTab, type InsightsTab, pagesTabShown, switchOffLine } from "./insightsView";
import { ICON_BUTTON } from "./panelStyles";
import EmptyBlock from "./EmptyBlock";
import { BODY, ExportCsvButton, HEADER, TitleRow } from "./InsightsPanelHeader";
import InsightsSkeleton from "./InsightsSkeleton";
import Stats from "./InsightsStats";
import PagesTab from "./PagesTab";
import ReactionsTab from "./ReactionsTab";
import ViewersTab from "./ViewersTab";
import { useLinkInsights, VIDEO_NAME } from "./useLinkInsights";

/**
 * The NDA tab's slot. `InsightsPanelFor` fills it itself from the link's NDA
 * accepts (`useNdaAccepts`, `NdaTab`) once the link has a text or any
 * accepts; a caller may hand one in instead. The tab appears last, after
 * Reactions, with its count, and its body scrolls like the others. `count`
 * is `null` while more accepts are still to load.
 */
export interface NdaTabSlot {
  count: number | null;
  content: ReactNode;
}

/** The panel of a link revoked while it was open. */
export const LINK_TURNED_OFF = "This link is turned off";
export const LINK_TURNED_OFF_BODY = "People with the link can't open it any more. Share the file again to make a new link.";

/**
 * The panel, top to bottom: a fixed header (the name, "Shared … · link on"
 * and any switch that is off, the Link settings gear, Close, then the
 * capture's preview and the link with Copy), a fixed summary of the numbers,
 * fixed tabs (Comments, Viewers, Reactions), and one scrolling body for the
 * selected tab. With twenty comments only the body scrolls, so the header and
 * the counts stay in view.
 */
export default function InsightsPanelFor({
  shareToken,
  fileName,
  file,
  onClose,
  focusHeading = false,
  nda: ndaSlot,
}: {
  shareToken: string;
  fileName: string;
  file?: FormattedUserFile;
  onClose: () => void;
  /** Take focus on mount: the panel stayed open while its content changed. */
  focusHeading?: boolean;
  /** The NDA tab, when there is one (see `NdaTabSlot`); none draws no tab. */
  nda?: NdaTabSlot;
}) {
  const tabsId = useId();
  const titleId = useId();
  const [chosenTab, setChosenTab] = useState<InsightsTab | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusHeading) document.getElementById(titleId)?.focus();
    // Once, on mount: later renders must not pull focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const {
    commentsEnabled,
    setMediaMs,
    durationMs,
    summary,
    turnedOff,
    link,
    media,
    source,
    subtitle,
    insights,
    switches,
    reactions,
    moderation,
    ndaAccepts,
    group,
    settings,
    offLine,
    notCounting,
    commentList,
    commentCount,
    plan,
    loading,
    viewers,
    viewerNames,
    viewerIds,
  } = useLinkInsights({ shareToken, fileName, file });

  // Link settings: a view of the panel, kept open or not per link, and
  // what opened it, for focus on the way back.
  const settingsView = useLinkSettingsView(fileLinkViewKey(shareToken));
  const settingsOpener = useRef<HTMLElement | null>(null);
  const openSettings = (from: HTMLElement) => {
    settingsOpener.current = from;
    settingsView.show();
  };

  // The NDA tab, once the link has a text or any accepts (Rust says whether
  // the server has NDAs). A slot handed in by the caller wins.
  const nda: NdaTabSlot | undefined =
    ndaSlot ??
    (ndaAccepts.shown
      ? {
          count: ndaAccepts.query.hasNextPage ? null : ndaAccepts.count,
          content: <NdaTab state={ndaAccepts} viewerNames={viewerNames} viewers={viewerIds} shareToken={shareToken} fileName={fileName} />,
        }
      : undefined);
  const tabs: InsightsTabItem[] = [];
  if (commentsEnabled) {
    tabs.push({ key: "comments", label: "Comments", count: moderation.comments.isSuccess ? commentList.length : null });
  }
  if (insights.isSuccess) tabs.push({ key: "viewers", label: "Viewers", count: viewers ? viewers.length : null });
  if (group.shown) tabs.push({ key: "people", label: "People", count: group.count });
  // Only on a server with document views (Rust sends `pages` only then).
  const pages = insights.data?.pages ?? null;
  if (insights.isSuccess && pagesTabShown(pages, fileName)) tabs.push({ key: "pages", label: "Pages", count: null });
  if (commentsEnabled) {
    tabs.push({ key: "reactions", label: "Reactions", count: reactions.isSuccess ? reactions.data.total : null });
  }
  if (nda) tabs.push({ key: "nda", label: "NDA", count: nda.count });
  const has = (key: InsightsTab | null) => key !== null && tabs.some((t) => t.key === key);
  const fallback = defaultInsightsTab(commentCount);
  const tab: InsightsTab | null = has(chosenTab) ? chosenTab : has(fallback) ? fallback : (tabs[0]?.key ?? null);
  const goToTab = (next: InsightsTab) => {
    setChosenTab(next);
    scrollRef.current?.scrollTo?.({ top: 0 });
  };

  const tabContent = (key: InsightsTab): ReactNode => {
    switch (key) {
      case "comments":
        return (
          <CommentsTab
            moderation={moderation}
            plan={plan}
            offLine={switchOffLine(settings, "comments")}
            onTurnOn={openSettings}
          />
        );
      case "viewers":
        return insights.data ? (
          <ViewersTab
            shareToken={shareToken}
            insights={insights.data}
            notCounting={notCounting}
            offLine={switchOffLine(settings, "insights")}
            onTurnOn={openSettings}
            onUpgrade={onClose}
            video={VIDEO_NAME.test(fileName)}
            durationMs={durationMs}
            comments={commentsEnabled ? commentList : []}
          />
        ) : null;
      case "pages":
        return pages ? (
          <PagesTab
            pages={pages}
            notCounting={notCounting}
            offLine={switchOffLine(settings, "insights")}
            onTurnOn={openSettings}
            onUpgrade={onClose}
          />
        ) : null;
      case "reactions":
        return (
          <ReactionsTab
            reactions={reactions}
            offLine={switchOffLine(settings, "reactions")}
            onTurnOn={openSettings}
          />
        );
      case "people":
        return <PeopleTab state={group} />;
      case "nda":
        return nda?.content ?? null;
    }
  };

  const settingsOpen = settingsView.isOpen && !turnedOff;
  const insightsBase = (
    <>
      <header className={HEADER}>
        {source}
        <TitleRow
          fileName={fileName}
          titleId={titleId}
          autofocus={!settingsOpen}
          onClose={onClose}
          subtitle={turnedOff ? LINK_TURNED_OFF : [subtitle, offLine].filter(Boolean).join(" · ")}
          settings={
            !turnedOff && (
            <>
            {viewers && viewers.length > 0 && <ExportCsvButton shareToken={shareToken} fileName={fileName} />}
            <button
              type="button"
              {...{ [SETTINGS_TRIGGER_ATTR]: "" }}
              aria-label={LINK_SETTINGS}
              onClick={(e) => openSettings(e.currentTarget)}
              className={ICON_BUTTON}
            >
              <Settings className="size-4" aria-hidden />
            </button>
            </>
            )
          }
        />
        {!turnedOff && (
          <div className="mt-4 flex flex-col gap-3">
            <MediaPreview media={media} fileName={fileName} onDuration={setMediaMs} />
            <LinkField link={link} />
          </div>
        )}
      </header>

      {turnedOff ? (
        <div className={BODY}>
          <EmptyBlock icon={<Link2 className="size-[18px]" />} title={LINK_TURNED_OFF} body={LINK_TURNED_OFF_BODY} />
        </div>
      ) : loading ? (
        <div className={BODY}>
          <InsightsSkeleton />
        </div>
      ) : (
        <>
          <Stats
            insights={insights}
            notCounting={notCounting}
            video={VIDEO_NAME.test(fileName)}
            commentCount={!commentsEnabled ? undefined : moderation.comments.isSuccess ? commentList.length : null}
          />
          {tabs.length > 1 && tab && (
            <div className="shrink-0 px-6 pt-5">
              <InsightsTabs idBase={tabsId} tabs={tabs} active={tab} onChange={goToTab} />
            </div>
          )}
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-4" data-testid="insights-body">
            {tabs.length > 1
              ? tabs.map(({ key }) => (
                  <TabPanel key={key} idBase={tabsId} tabKey={key} activeTab={tab ?? ""}>
                    {tabContent(key)}
                  </TabPanel>
                ))
              : tab && tabContent(tab)}
          </div>
        </>
      )}
    </>
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden font-geist" data-testid="insights-panel">
      <ListingKeeper />
      <PanelViews
        open={settingsOpen}
        opener={settingsOpener}
        base={insightsBase}
        settings={
          <LinkSettingsView view={settingsView}>
            <FileLinkSettings
              shareToken={shareToken}
              fileName={fileName}
              share={summary}
              switches={switches}
              onLeave={onClose}
            />
          </LinkSettingsView>
        }
      />
    </div>
  );
}
