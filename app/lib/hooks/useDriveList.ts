"use client";

import { useCallback, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useRefreshWhileSyncing } from "@/app/lib/hooks/useRefreshWhileSyncing";
import { fetchSyncFoldersWithStats } from "@/app/lib/tauri/syncFolders";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";

/**
 * How often the sizes are read again while a sync runs. Slower than the Drive
 * page's own list (6 s): this backs the first screen, which nobody opens to
 * watch a drive grow.
 */
const REFRESH_WHILE_SYNCING_MS = 30_000;

/** The one cached read of the account's drives. */
export const driveListQuery = (address: string | null) => ({
  queryKey: ["drive-list", address],
  queryFn: () => fetchSyncFoldersWithStats(address as string),
  enabled: Boolean(address),
  refetchOnWindowFocus: false,
  // The drives on this computer are read without a connection.
  networkMode: "always" as const,
});

/**
 * Every drive on the account, from the same read as the Drive page's list
 * (`fetchSyncFoldersWithStats`), cached so coming back to the page shows the
 * rows at once while they are read again.
 *
 * Nothing polls while no sync runs.
 */
export function useDriveList() {
  const { polkadotAddress } = useWalletAuth();
  const syncPathRefreshTrigger = useAtomValue(triggerSyncPathRefreshAtom);

  const { data, error, isPending, isError, refetch } = useQuery({
    ...driveListQuery(polkadotAddress),
    staleTime: 0,
  });

  // `cancelRefetch: false` joins a read already under way instead of starting
  // a second one.
  const refresh = useCallback(() => refetch({ cancelRefetch: false }), [refetch]);

  // A drive added, removed or shared elsewhere in the app.
  useEffect(() => {
    if (syncPathRefreshTrigger > 0) void refresh();
  }, [syncPathRefreshTrigger, refresh]);

  useRefreshWhileSyncing(refresh, Boolean(polkadotAddress), REFRESH_WHILE_SYNCING_MS);

  return { data, error, isPending, isError, refresh };
}
