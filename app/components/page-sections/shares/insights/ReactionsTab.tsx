"use client";

import { useMemo } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { SmilePlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ReactionCount, ShareReactions } from "@/app/lib/tauri/shareInsights";
import { useIsOnline } from "@/app/lib/hooks/useIsOnline";

import { EmptyLine } from "./EmptyLine";
import { SwitchOffNotice } from "./LinkSettings";
import { loadErrorLine } from "./insightsView";
import { BAR_FILL, BAR_TRACK, CHART_LABEL, MUTED, SKELETON } from "./panelStyles";

/** Reaction totals, most first. */
export function sortedReactions(reactions: ShareReactions | null | undefined): ReactionCount[] {
  return [...(reactions?.counts ?? [])].sort((a, b) => b.count - a.count);
}

/**
 * The Reactions tab: a bar per emoji, most first. Shown whatever the
 * Reactions switch says (it hides the bar from viewers, not the totals from
 * the owner) and on every plan, since they are not a locked insight.
 */
export default function ReactionsTab({
  reactions,
  offLine,
  onTurnOn,
}: {
  reactions: UseQueryResult<ShareReactions>;
  offLine: string | null;
  onTurnOn: (from: HTMLElement) => void;
}) {
  const online = useIsOnline();
  const sorted = useMemo(() => sortedReactions(reactions.data), [reactions.data]);
  const max = sorted[0]?.count ?? 0;
  return (
    <div>
      {offLine && <SwitchOffNotice line={offLine} onTurnOn={onTurnOn} />}
      {reactions.isPending ? (
        <div className={cn(SKELETON, "h-8")} />
      ) : reactions.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className={cn("text-sm", MUTED)}>{loadErrorLine("reactions", reactions.error, online)}</p>
          <Button variant="secondary" size="compact" onClick={() => void reactions.refetch()}>
            Try again
          </Button>
        </div>
      ) : sorted.length === 0 ? (
        <EmptyLine icon={<SmilePlus />} text="No reactions yet" />
      ) : (
        <ul className="flex flex-col gap-[7px]" aria-label="Reaction totals">
          {sorted.map(({ emoji, count }) => (
            <li key={emoji} className="grid grid-cols-[22px_minmax(0,1fr)_28px] items-center gap-2.5">
              <span className="text-base leading-none">{emoji}</span>
              <span aria-hidden className={cn(BAR_TRACK, "h-1.5")}>
                <span className={BAR_FILL} style={{ width: max > 0 ? `${(count / max) * 100}%` : 0, display: "block" }} />
              </span>
              <span className={cn("text-right text-xs font-medium", CHART_LABEL)}>
                {count}
                <span className="sr-only">{count === 1 ? " reaction" : " reactions"}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
