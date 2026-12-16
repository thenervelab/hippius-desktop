"use client";

import { FileText } from "lucide-react";

import { cn } from "@/lib/utils";
import type { Gated, InsightsPages } from "@/app/lib/tauri/shareInsights";

import { EmptyLine } from "./EmptyLine";
import { SwitchOffNotice } from "./LinkSettings";
import { RetentionChart } from "./RetentionChart";
import { PageBars } from "./PageBars";
import {
  biggestPageDrop,
  formatWatched,
  longestPage,
  pageReachSummary,
  pagesLockCopy,
  pageTimeSummary,
  SAMPLE_DOCUMENT_VIEWERS,
  SAMPLE_PAGES,
} from "./insightsView";
import { STRONG } from "./panelStyles";
import Locked from "./LockedInsights";
import Section from "./PanelSection";
import { ViewerRows } from "./ViewersTab";

/**
 * The Pages tab, for a PDF, Word or PowerPoint link, laid out as the
 * console's: where people stopped (the share of visits that reached each
 * page, and the page after which most left), then the time per page (the
 * median on each, and the page people spent longest on). On the free plan,
 * the lock over the same charts drawn from sample pages.
 */
export default function PagesTab({
  pages,
  notCounting,
  offLine,
  onTurnOn,
  onUpgrade,
}: {
  pages: Gated<InsightsPages | null>;
  notCounting: boolean;
  offLine: string | null;
  onTurnOn: (from: HTMLElement) => void;
  onUpgrade: () => void;
}) {
  if (pages.state === "locked") {
    // SAMPLE data only, blurred: Rust sends no pages for a locked link.
    return (
      <Locked {...pagesLockCopy({ notCounting })} onUpgrade={onUpgrade}>
        <div className="flex flex-col gap-4 p-3.5 pt-10">
          <PageCharts pages={SAMPLE_PAGES} />
          <ViewerRows viewers={SAMPLE_DOCUMENT_VIEWERS} video={false} />
        </div>
      </Locked>
    );
  }
  const notice = offLine ? <SwitchOffNotice line={offLine} onTurnOn={onTurnOn} /> : null;
  if (!pages.value) {
    return (
      <>
        {notice}
        <EmptyLine icon={<FileText />} text="No page views yet" />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {notice}
      <PageCharts pages={pages.value} />
    </div>
  );
}

/**
 * A document's two page charts, one point per page: where people stopped
 * and the time per page. A one page document has no curve to draw, so it
 * gets its one time instead.
 */
export function PageCharts({ pages }: { pages: InsightsPages }) {
  const { reach, medianMs } = pages;
  const n = reach.length;
  if (n < 2) {
    return (
      <Section title="Time on page">
        <p className={cn("text-[13px] tabular-nums", STRONG)}>{formatWatched(medianMs[0] ?? 0)}</p>
      </Section>
    );
  }
  const drop = biggestPageDrop(reach);
  const longest = longestPage(medianMs);
  const ends = ["Page 1", `Page ${n}`] as const;
  return (
    <div className="flex flex-col gap-5" data-testid="insights-pages">
      <Section title="Where people stopped" aside={drop ? `Most left after page ${drop.afterPage}` : undefined}>
        <RetentionChart
          values={reach}
          durationMs={null}
          summary={pageReachSummary(reach)}
          pointLabel={(i) => ({ at: `Page ${i + 1}`, value: `${Math.round(reach[i] ?? 0)}% saw it` })}
          endLabels={ends}
          testId="insights-page-reach"
        />
      </Section>
      <Section title="Time per page" aside={longest !== null ? `Longest on page ${longest}` : undefined}>
        <PageBars
          values={medianMs}
          listLabel="Time per page"
          summary={pageTimeSummary(medianMs)}
          label={(i) => `Page ${i + 1}`}
          valueText={(i) => formatWatched(medianMs[i] ?? 0)}
          testId="insights-page-time"
        />
      </Section>
    </div>
  );
}
