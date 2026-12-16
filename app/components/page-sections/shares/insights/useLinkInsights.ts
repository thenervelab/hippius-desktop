"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useAtomValue } from "jotai";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { shareCommentsEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { findCachedShare } from "@/app/lib/hooks/useSharedFiles";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { getShareInsights, getShareReactions, listShareComments } from "@/app/lib/tauri/shareInsights";

import { useCommentModeration } from "./CommentThreads";
import { useAppLocked } from "./PanelLink";
import { usePanelMedia } from "./PanelMedia";
import { locationOf, panelLink } from "./panelLinkMedia";
import { useLinkSwitches } from "./LinkSettings";
import {
  commentsQueryKey,
  groupInsightsQueryKey,
  insightsQueryKey,
  ndaAcceptsQueryKey,
  PANEL_QUERY,
  reactionsQueryKey,
} from "./queryKeys";
import { useUnlockCount } from "./useUnlockCount";
import { useNdaAccepts } from "./NdaTab";
import { useGroupInsights } from "./PeopleTab";
import { estimateDurationMs, headerLine, switchesOffLine } from "./insightsView";

export const VIDEO_NAME = /\.(mp4|mov|m4v|webm|mkv)$/i;

/**
 * Everything the panel reads about one link: the listing's row, the preview
 * and length of its recording, the numbers, and what each tab lists. The
 * panel only lays it out.
 */
export function useLinkInsights({ shareToken, fileName, file }: { shareToken: string; fileName: string; file?: FormattedUserFile }) {
  const commentsEnabled = useAtomValue(shareCommentsEnabledAtom);

  // Unlocked while open: read again what needed the account's key (comment
  // texts, viewer emails, names, the NDA text), so it shows without reopening.
  const queryClient = useQueryClient();
  const unlocks = useUnlockCount();
  useEffect(() => {
    if (unlocks === 0) return;
    for (const queryKey of [
      insightsQueryKey(shareToken),
      commentsQueryKey(shareToken),
      ndaAcceptsQueryKey(shareToken),
      groupInsightsQueryKey(shareToken),
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  }, [unlocks, shareToken, queryClient]);

  // The recording's length, read off the capture's preview when it is on
  // this device; otherwise worked out from the viewers (`estimateDurationMs`).
  const [mediaMs, setMediaMs] = useState<number | null>(null);
  // Only a recording has a length: a document's viewers carry reading time,
  // which would otherwise read as one in the header's line.
  const recordingMs = useDurationMs(shareToken, mediaMs);
  const durationMs = VIDEO_NAME.test(fileName) ? recordingMs : null;
  const summary = useCachedShare(shareToken);
  // Seen in the listing, then gone from it: the link was revoked (from
  // Shared Links, say) while its panel was open.
  const seenInListing = useRef(false);
  if (summary) seenInListing.current = true;
  const turnedOff = seenInListing.current && summary === null;
  // The link to show and copy, and a picture of the capture, each only as far
  // as this computer can open them: see `panelLink` and `planPanelMedia`.
  const appLocked = useAppLocked();
  const link = panelLink(summary, appLocked);
  const { media, source } = usePanelMedia({ file, fileName, location: locationOf(summary), unlocked: !appLocked });
  const subtitle = headerLine({
    sharedAt: summary?.createdAt ?? null,
    durationMs,
    expiresAt: summary ? summary.expiresAt : undefined,
  });

  const insights = useQuery({
    queryKey: insightsQueryKey(shareToken),
    queryFn: () => getShareInsights(shareToken),
    ...PANEL_QUERY,
  });
  const switches = useLinkSwitches(shareToken);
  const reactions = useQuery({
    queryKey: reactionsQueryKey(shareToken),
    queryFn: () => getShareReactions(shareToken),
    ...PANEL_QUERY,
    enabled: commentsEnabled,
  });
  const moderation = useCommentModeration(shareToken, commentsEnabled);
  const ndaAccepts = useNdaAccepts(shareToken);
  // Insights by person, when the link's file went to more than one link.
  const group = useGroupInsights(shareToken);
  const settings = switches.current.data ?? null;
  // What the link has turned off, said once in the header's line; the gear
  // changes it.
  const offLine = switchesOffLine(settings);
  const notCounting = settings?.offered.insights === true && !settings.on.insights;

  const commentList = moderation.comments.data?.comments ?? [];
  const commentCount = commentsEnabled ? commentList.length : 0;
  const plan = insights.data?.plan ?? null;

  // A link nothing has happened on yet shows its zeros and each tab's one
  // empty line, the same layout as a busy one.
  const loading = insights.isPending;

  const viewers = insights.data?.viewers.state === "shown" ? insights.data.viewers.value : null;
  // The NDA tab names a person the way the Viewers tab does.
  const viewerNames = useMemo(
    () => Object.fromEntries((viewers ?? []).map((v) => [v.viewerId, v.name ?? v.email ?? null])),
    [viewers],
  );
  const viewerIds = useMemo(
    () => Object.fromEntries((viewers ?? []).map((v) => [v.viewerId, { name: v.name, email: v.email ?? null }])),
    [viewers],
  );

  return {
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
  };
}

/** The recording's length: the capture's own, else what the viewers pin it to. */
export function useDurationMs(shareToken: string, mediaMs: number | null): number | null {
  const commentsEnabled = useAtomValue(shareCommentsEnabledAtom);
  const insights = useQuery({
    queryKey: insightsQueryKey(shareToken),
    queryFn: () => getShareInsights(shareToken),
    ...PANEL_QUERY,
  });
  const comments = useQuery({
    queryKey: commentsQueryKey(shareToken),
    queryFn: () => listShareComments(shareToken),
    ...PANEL_QUERY,
    enabled: commentsEnabled,
  });
  if (mediaMs !== null) return mediaMs;
  const viewers = insights.data?.viewers;
  if (!viewers || viewers.state !== "shown") return null;
  return estimateDurationMs(viewers.value, comments.data?.comments ?? []);
}

/**
 * A link's row from the share listing already loaded (`findCachedShare`),
 * kept current: the header shows a new link's date once the listing that
 * Create link asked for arrives, and a link revoked elsewhere (Shared Links)
 * drops out. Nothing is fetched for it.
 */
export function useCachedShare(shareToken: string) {
  const queryClient = useQueryClient();
  const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
  const read = useCallback(() => findCachedShare(queryClient, shareToken), [queryClient, shareToken]);
  return useSyncExternalStore(subscribe, read, read);
}
