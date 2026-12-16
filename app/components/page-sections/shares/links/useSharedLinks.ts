"use client";

import React from "react";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { mergeActiveShareRows, withLinkActivity } from "@/app/(pages)/shares/shareRowDisplay";
import {
  folderShareFeatureEnabledAtom,
  shareFeatureEnabledAtom,
  shareInsightsEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { FOLDER_SHARES_QUERY_KEY } from "@/app/lib/hooks/useFolderShares";
import { getLinkActivity } from "@/app/lib/tauri/folderInsights";
import { listShareHistory } from "@/app/lib/tauri/shareHistory";
import { listFolderShares, listShares } from "@/app/lib/tauri/shares";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { LINK_ACTIVITY_QUERY_KEY } from "@/components/page-sections/shares/folder-insights/folderInsightsTarget";
import { LIVE_DATA_REFRESH_MS } from "@/lib/constants";

export const SHARES_QUERY_KEY = "shares-list";
export const HISTORY_QUERY_KEY = "shares-history-list";

/** Everything the Shared Links page lists, each read on its own capability. */
export function useSharedLinks() {
  const { polkadotAddress } = useWalletAuth();
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);

  const { data, isLoading, error } = useQuery({
    queryKey: [SHARES_QUERY_KEY, polkadotAddress],
    queryFn: () => listShares(),
    enabled: Boolean(polkadotAddress) && shareEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  // Gated on the `folder_shares` capability, not just the share flag: the
  // endpoint only exists on new servers, so an old deployment sees no
  // request and the page simply shows no folder rows.
  const { data: folderData } = useQuery({
    queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress],
    queryFn: () => listFolderShares(),
    enabled: Boolean(polkadotAddress) && shareEnabled && folderSharesEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  const { data: historyData } = useQuery({
    queryKey: [HISTORY_QUERY_KEY, polkadotAddress],
    queryFn: () => listShareHistory(),
    enabled: Boolean(polkadotAddress) && shareEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  // Views, comments and each link's Insights switch, read by Rust from the
  // same listings. Only on a server with Insights; the table never waits on it.
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const { data: activity } = useQuery({
    queryKey: [LINK_ACTIVITY_QUERY_KEY, polkadotAddress],
    queryFn: () => getLinkActivity(),
    enabled: Boolean(polkadotAddress) && shareEnabled && insightsEnabled,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: LIVE_DATA_REFRESH_MS,
  });

  const mergedRows = React.useMemo(
    () => withLinkActivity(mergeActiveShareRows(data, folderData), activity),
    [data, folderData, activity],
  );

  return { shareEnabled, data, folderData, historyData, mergedRows, isLoading, error };
}
