"use client";

import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { EyeOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ShareInsights } from "@/app/lib/tauri/shareInsights";
import { useIsOnline } from "@/app/lib/hooks/useIsOnline";

import { formatPercent, loadErrorLine } from "./insightsView";
import { CARD, HAIRLINE, MUTED, RING, SKELETON, STRONG } from "./panelStyles";

export function anyLocked(insights: ShareInsights): boolean {
  return (
    insights.completion.state === "locked" || insights.retention.state === "locked" || insights.viewers.state === "locked"
  );
}

/**
 * The numbers that stay in view above the tabs, three cells in one box:
 * Views, Viewers, and Comments, or for a recording how much of it people
 * watched on average. What the free plan does not include is not drawn here
 * (a locked recording shows Comments instead); the Viewers tab carries its
 * lock. `commentCount` is `undefined` on a server without comments (the
 * cell is left out) and `null` while they load.
 */
export default function Stats({
  insights,
  notCounting,
  video,
  commentCount,
}: {
  insights: UseQueryResult<ShareInsights>;
  notCounting: boolean;
  video: boolean;
  commentCount: number | null | undefined;
}) {
  const online = useIsOnline();
  if (insights.isError) {
    return (
      <section aria-label="Summary" className="shrink-0 px-6 pt-5">
        <div role="alert" className={cn("flex flex-col items-start gap-2 p-3", CARD)}>
          <p className="text-sm text-grey-20 dark:text-grey-dark-800">
            {loadErrorLine("insights", insights.error, online)}
          </p>
          <Button variant="defaultStable" size="sm" onClick={() => void insights.refetch()}>
            Try again
          </Button>
        </div>
      </section>
    );
  }
  const data = insights.data!;
  const locked = anyLocked(data);
  if (locked && notCounting) {
    // A free link that is not counting views has no real numbers at all.
    return (
      <section aria-label="Summary" className="shrink-0 px-6 pt-5">
        <p className={cn("flex items-center gap-1.5 text-[13.5px] font-medium", MUTED)}>
          <EyeOff aria-hidden className="size-3.5" />
          Not counting views
        </p>
      </section>
    );
  }
  const completion = video && data.completion.state === "shown" ? data.completion.value : null;
  const cells: Array<{ label: string; value: ReactNode }> = [
    { label: "Views", value: data.totalViews },
    { label: "Viewers", value: data.uniqueViewers },
  ];
  if (completion !== null) cells.push({ label: "Watched", value: formatPercent(completion) });
  else if (commentCount !== undefined) {
    cells.push({
      label: "Comments",
      value: commentCount ?? <span aria-hidden className={cn(SKELETON, "inline-block h-5 w-6 align-middle")} />,
    });
  }
  return (
    <section aria-label="Summary" className="shrink-0 px-6 pt-5">
      <dl
        className={cn("grid rounded-[10px]", RING)}
        style={{ gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))` }}
      >
        {cells.map(({ label, value }, i) => (
          <div key={label} className={cn("flex min-w-0 flex-col-reverse px-3.5 py-3", i > 0 && cn("border-l", HAIRLINE))}>
            <dt className={cn("mt-0.5 truncate text-xs", MUTED)}>{label}</dt>
            <dd className={cn("truncate text-[22px] font-semibold leading-7 tracking-[-0.4px] tabular-nums", STRONG)}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
