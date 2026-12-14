"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { GOLDEN_HIPPO_ENABLED } from "@/lib/featureFlags";
import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/lib/hooks/api/useDriveStorageStats";
import { displayEmail, isPlaceholderEmail } from "@/lib/utils/displayEmail";
import { useWalletAuth } from "@/lib/wallet-auth-context";

import { signInStamp } from "./auto-open";
import { createInvokeClient, type GoldenHippoClient } from "./client";
import type { GoldenHippoState } from "./contract";
import { isLocked, requestUnlockRecheck } from "./unlock-watch";

/**
 * A client handed down by a test. Unset in the app, where the client is the
 * real API through Rust for the signed-in account.
 */
export const GoldenHippoClientContext = createContext<GoldenHippoClient | null>(null);

export const goldenHippoKeys = {
  all: ["golden-hippo"] as const,
  state: (account: string, demo: boolean) => ["golden-hippo", "state", account, demo] as const,
};

/** The Golden Hippo client for this session, or null when signed out. */
export function useGoldenHippoClient(): GoldenHippoClient | null {
  const injected = useContext(GoldenHippoClientContext);
  const { polkadotAddress, isAuthenticated } = useWalletAuth();
  return useMemo(() => {
    if (injected) return injected;
    if (!isAuthenticated || !polkadotAddress) return null;
    return createInvokeClient(polkadotAddress);
  }, [injected, isAuthenticated, polkadotAddress]);
}

/** Who the card belongs to, for its cache key and what this app remembers. */
export function useGoldenHippoAccount(): string {
  const { oauthSession, polkadotAddress } = useWalletAuth();
  return String(oauthSession?.userId ?? oauthSession?.substrateAddress ?? polkadotAddress ?? "signed-out");
}

/** This sign-in, for remembering that the dialog opened by itself in it (`signInStamp`). */
export function useGoldenHippoSignIn(): string {
  const { oauthSession } = useWalletAuth();
  return signInStamp(oauthSession);
}

/**
 * Who plays, for the back of the card: the account's email, else its name
 * (first when the email is a private Apple address, `relay`, which means
 * nothing to its owner); null when neither is real.
 */
export function useGoldenHippoPlayer(relay: boolean): string | null {
  const { oauthSession } = useWalletAuth();
  const email = displayEmail(oauthSession?.email) ?? null;
  const raw = oauthSession?.username;
  const name = raw && !isPlaceholderEmail(raw) && !raw.includes("@") ? raw : null;
  if (email && !relay) return email;
  return name ?? email;
}

/** This account's campaign state. The card decides what an error means. */
export function useGoldenHippoState(client: GoldenHippoClient | null): UseQueryResult<GoldenHippoState, Error> {
  const account = useGoldenHippoAccount();
  return useQuery<GoldenHippoState, Error>({
    queryKey: goldenHippoKeys.state(account, client?.isDemo ?? false),
    queryFn: () => client!.getState(),
    enabled: !!client,
    retry: false,
    staleTime: 60_000,
    // A locked gift is read again on every return to the app: the upload or
    // the email that unlocks it may have happened elsewhere (the browser,
    // the web app, the mobile app).
    refetchOnWindowFocus: (query) => (isLocked(query.state.data) ? "always" : true),
  });
}

/**
 * Reads the state again after an action that can unlock the gift (an email
 * linked in the browser). While the gift is locked the provider keeps
 * reading with a short backoff until the server counts it
 * (`unlock-watch.ts`). Does nothing in a build without the campaign.
 */
export function useRefreshGoldenHippo(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    if (!GOLDEN_HIPPO_ENABLED) return;
    if (requestUnlockRecheck()) return;
    void queryClient.invalidateQueries({ queryKey: goldenHippoKeys.all });
  }, [queryClient]);
}

/**
 * A file finished uploading: the first one is what unlocks a gift that asks
 * for an upload. Like `useRefreshGoldenHippo`, and the provider also
 * remembers the upload for this session, so the gift says "unlocking" (not
 * "Upload a file") while the server counts it.
 */
export function useGoldenHippoUploadFinished(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    if (!GOLDEN_HIPPO_ENABLED) return;
    if (requestUnlockRecheck("upload")) return;
    void queryClient.invalidateQueries({ queryKey: goldenHippoKeys.all });
  }, [queryClient]);
}

/**
 * How many files this account's Drive holds by the storage figures a page
 * already read (`useDriveStorageStats`), or 0. Only reads what is cached: it
 * never asks for them.
 */
export function useCachedDriveFileCount(): number {
  const queryClient = useQueryClient();
  const subscribe = useCallback((onChange: () => void) => queryClient.getQueryCache().subscribe(onChange), [queryClient]);
  const read = useCallback(() => {
    let files = 0;
    for (const [, data] of queryClient.getQueriesData<{ fileCount?: unknown } | null>({
      queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY],
    })) {
      const count = data?.fileCount;
      if (typeof count === "number" && Number.isFinite(count)) files = Math.max(files, count);
    }
    return files;
  }, [queryClient]);
  return useSyncExternalStore(subscribe, read, () => 0);
}
