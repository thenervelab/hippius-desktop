"use client";

import { type ReactNode, useId, useState } from "react";
import { useAtomValue } from "jotai";
import { ChevronDown, Eye } from "lucide-react";

import { cn } from "@/lib/utils";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import type { InsightsViewer, ShareComment, ShareInsights } from "@/app/lib/tauri/shareInsights";

import { DriveLockedLine, useDriveLocked } from "./DriveUnlock";
import { EmptyLine } from "./EmptyLine";
import { ViewerIdentity } from "./ViewerIdentity";
import { SwitchOffNotice } from "./LinkSettings";
import { RetentionChart } from "./RetentionChart";
import { ViewerVisits } from "./ViewerVisits";
import {
  biggestDrop,
  countLabel,
  formatAgo,
  formatMomentAt,
  formatPercent,
  formatWatched,
  lockCopy,
  pagesSeenLabel,
  SAMPLE_AVERAGE_WATCH_MS,
  SAMPLE_COMPLETION,
  SAMPLE_RETENTION,
  SAMPLE_STILL_VIEWERS,
  SAMPLE_UNIQUE_VIEWERS,
  SAMPLE_VIEWERS,
  SAMPLE_VIEWS,
  VIEWERS_PAGE,
} from "./insightsView";
import { BAR_FILL, BAR_TRACK, DIVIDE, FOCUS, HAIRLINE, MUTED, STRONG, TEXT_LINK } from "./panelStyles";
import { anyLocked } from "./InsightsStats";
import Locked from "./LockedInsights";
import Section from "./PanelSection";

/** "47 views" on the left; who viewed on the right. */
export function Hero({ views, aside }: { views: number; aside: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <p className={cn("flex items-baseline gap-1.5", STRONG)}>
        <span className="text-[28px] font-semibold leading-none tracking-[-0.03em] tabular-nums">{views}</span>
        <span className={cn("text-sm font-medium", MUTED)}>{views === 1 ? "view" : "views"}</span>
      </p>
      <div className={cn("flex min-w-0 items-center justify-end gap-1.5 text-right text-xs", MUTED)}>{aside}</div>
    </div>
  );
}

export function KpiStrip({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl
      className={cn("grid overflow-hidden rounded-[12px] border", HAIRLINE)}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map(({ label, value }, i) => (
        <div key={label} className={cn("flex min-w-0 flex-col gap-0.5 px-2.5 py-2", i > 0 && cn("border-l", HAIRLINE))}>
          <dt className={cn("truncate text-[11.5px]", MUTED)}>{label}</dt>
          <dd className={cn("truncate text-[18px] font-semibold leading-7 tabular-nums tracking-[-0.01em]", STRONG)}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The Viewers tab: where people stopped (for a recording) and who viewed,
 * most recent first. On the free plan, the lock over sample data.
 */
export default function ViewersTab({
  shareToken,
  insights,
  notCounting,
  offLine,
  onTurnOn,
  onUpgrade,
  video,
  durationMs,
  comments,
}: {
  /** The link, whose real viewers open into their own visits. */
  shareToken: string;
  insights: ShareInsights;
  /** The link's Insights switch is off, so its view counts are not being kept. */
  notCounting: boolean;
  offLine: string | null;
  onTurnOn: (from: HTMLElement) => void;
  onUpgrade: () => void;
  /** A recording, so it has watch time; a picture or other file has none. */
  video: boolean;
  durationMs: number | null;
  comments: ShareComment[];
}) {
  const { retention, viewers } = insights;
  const driveLocked = useDriveLocked();

  if (anyLocked(insights)) {
    // Everything here is drawn from SAMPLE data, blurred, with no real value
    // anywhere in it: Rust sends none for a locked metric. A free link that
    // is not counting views has no real numbers at all, so its counts are
    // samples under the lock too. A picture's sample has no watch time.
    return (
      <Locked {...lockCopy({ video, notCounting })} onUpgrade={onUpgrade}>
        <div className="flex flex-col gap-4 p-3.5 pt-10">
          {notCounting && (
            <Hero views={SAMPLE_VIEWS} aside={<span>{countLabel(SAMPLE_UNIQUE_VIEWERS, "person viewed", "people viewed")}</span>} />
          )}
          {video && (
            <>
              <KpiStrip
                items={[
                  { label: "Completion", value: formatPercent(SAMPLE_COMPLETION) },
                  { label: "Average watch", value: formatWatched(SAMPLE_AVERAGE_WATCH_MS) },
                ]}
              />
              <RetentionChart values={SAMPLE_RETENTION} durationMs={252_000} />
            </>
          )}
          <ViewerRows viewers={video ? SAMPLE_VIEWERS : SAMPLE_STILL_VIEWERS} video={video} />
        </div>
      </Locked>
    );
  }

  const notice = offLine ? <SwitchOffNotice line={offLine} onTurnOn={onTurnOn} /> : null;

  // Comments or reactions without a single counted view (a link that
  // stopped counting, say): one line, not a zero and an empty list.
  if (insights.totalViews === 0) {
    return (
      <>
        {notice}
        <EmptyLine icon={<Eye />} text="No views yet" />
      </>
    );
  }

  const retentionValues = retention.state === "shown" ? retention.value : null;
  const viewerRows = viewers.state === "shown" ? viewers.value : [];
  const identitiesLine = insights.identitiesUnreadable ?? null;
  const drop = retentionValues ? biggestDrop(retentionValues) : null;
  return (
    <div className="flex flex-col gap-5">
      {notice}
      {retentionValues && (
        <Section title="Where people stopped" aside={drop ? `Most left at ${formatMomentAt(drop.at, durationMs)}` : undefined}>
          <RetentionChart values={retentionValues} durationMs={durationMs} comments={comments} />
        </Section>
      )}
      {identitiesLine &&
        viewerRows.length > 0 &&
        (driveLocked ? <DriveLockedLine text={identitiesLine} /> : <p className={cn("text-sm", MUTED)}>{identitiesLine}</p>)}
      {viewerRows.length === 0 ? (
        <EmptyLine icon={<Eye />} text="No viewers listed yet" />
      ) : (
        <ViewerRows viewers={viewerRows} video={video} paged shareToken={shareToken} />
      )}
    </div>
  );
}

/**
 * Viewer rows; `paged` lists `VIEWERS_PAGE` at a time behind "Show more
 * viewers". Only a recording's rows say how much each viewer watched. With
 * `shareToken` (real viewers, never the locked samples) a row opens into
 * that viewer's visits.
 */
export function ViewerRows({
  viewers,
  video,
  paged = false,
  shareToken,
}: {
  viewers: InsightsViewer[];
  video: boolean;
  paged?: boolean;
  shareToken?: string;
}) {
  const [limit, setLimit] = useState(VIEWERS_PAGE);
  const shown = paged ? viewers.slice(0, limit) : viewers;
  return (
    <>
      <ul className={cn("@container flex flex-col divide-y", DIVIDE)} aria-label="Viewers">
        {shown.map((v) => (
          <ViewerRow key={v.viewerId} viewer={v} video={video} shareToken={shareToken} />
        ))}
      </ul>
      {shown.length < viewers.length && (
        <div className="mt-2 flex items-center justify-between gap-3">
          <button type="button" className={TEXT_LINK} onClick={() => setLimit((n) => n + VIEWERS_PAGE)}>
            Show more viewers
          </button>
          <span className={cn("text-xs tabular-nums", MUTED)}>
            {shown.length} of {viewers.length}
          </span>
        </div>
      )}
    </>
  );
}

/**
 * One viewer, most recent first: their avatar, who they are
 * (`ViewerIdentity`: the name, the email under it, or the email alone) and
 * when they last looked, and for a recording how much of it they watched.
 * No mark says the email is verified, as on the console: Rust drops every
 * email that fails the server's check, so an email on screen is always a
 * proven one. A wide panel gives the last visit a column of its own.
 */
export function ViewerRow({ viewer: v, video, shareToken }: { viewer: InsightsViewer; video: boolean; shareToken?: string }) {
  const watched = formatWatched(v.watchedMs);
  const caps = useAtomValue(serverCapabilitiesAtom);
  // Only real viewers on a server with Insights open into their visits.
  const opens = shareToken !== undefined && caps?.share_insights === true;
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const ago = v.lastViewedAt ? formatAgo(v.lastViewedAt) : null;
  const row = (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <ViewerIdentity
        name={v.name}
        email={v.email ?? null}
        aside={v.visits > 1 && <span className={cn("shrink-0 whitespace-nowrap text-xs", MUTED)}>{v.visits} visits</span>}
        meta={ago && <p className={cn("mt-px text-xs @md:hidden", MUTED)}>{ago}</p>}
      />
      {ago && (
        <p className={cn("hidden w-16 shrink-0 text-right text-xs tabular-nums @md:block", MUTED)} aria-hidden>
          {ago}
        </p>
      )}
      {/* A document's viewer: how many of its pages they saw. */}
      {!video && v.pagesSeen != null && v.pageCount != null && (
        <p className={cn("shrink-0 whitespace-nowrap text-xs tabular-nums", MUTED)}>
          {pagesSeenLabel(v.pagesSeen, v.pageCount)}
        </p>
      )}
      {video && v.completion !== null && (
        <>
          <div className={cn(BAR_TRACK, "w-[72px] shrink-0 @lg:w-[120px]")} aria-hidden>
            <div className={BAR_FILL} style={{ width: formatPercent(v.completion) }} />
          </div>
          <p className={cn("w-9 shrink-0 text-right text-xs tabular-nums", MUTED)} title={`Watched ${watched}`}>
            <span className="sr-only">Watched {watched}, </span>
            {formatPercent(v.completion)}
            <span className="sr-only"> of the recording</span>
          </p>
        </>
      )}
    </div>
  );
  if (!opens) return <li className="flex items-center gap-3 py-3">{row}</li>;
  return (
    <li className="py-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailId}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "-mx-2 flex w-[calc(100%+16px)] items-center gap-2 rounded-[10px] px-2 py-2 text-left transition-colors",
          "hover:bg-grey-90/60 dark:hover:bg-white/[0.04]",
          FOCUS,
        )}
      >
        {row}
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 transition-transform", MUTED, open && "rotate-180")} />
      </button>
      {open && (
        <div id={detailId} className="pb-2 pl-[44px] pt-1">
          <ViewerVisits shareToken={shareToken} viewerId={v.viewerId} />
        </div>
      )}
    </li>
  );
}
