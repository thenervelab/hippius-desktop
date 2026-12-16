"use client";

import { useCallback, useMemo } from "react";
import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";

import { SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import { useAccountAddress } from "@/app/lib/hooks/useAccountAddress";
import { useAtomValue } from "jotai";
import {
  manageableMemberDriveLabels,
  rolesByLocalLabel,
  writableMemberDriveLabels,
} from "@/app/lib/shared-drives/driveRowSharing";
import { parseFolderGrantLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { FOLDER_ROLES_ENABLED } from "@/app/lib/featureFlags";
import { folderShareInviteOffered } from "@/app/lib/utils/folderGrantGating";
import type { DriveRole } from "@/app/lib/shared-drives/roles";
import {
  isSharedDrivesUnavailable,
  listMyDriveMemberships,
  listMyFolderGrants,
  type DriveMembershipInfo,
  type MyFolderGrantInfo,
} from "@/app/lib/tauri/sharedDrives";

const EMPTY_ROLES: ReadonlyMap<string, DriveRole> = new Map();
const EMPTY_LIST: readonly DriveMembershipInfo[] = [];
const EMPTY_LABELS: ReadonlySet<string> = new Set();

export const SHARED_DRIVE_MEMBERSHIPS_QUERY_KEY = "shared-drive-memberships";

/**
 * The one memberships query. Every reader uses it, the row badges and the
 * "Shared with me" lists alike, so leaving or joining a drive invalidates
 * one key and every list on screen follows (see {@link refreshSharedWithMe}).
 * A Shared Drives page holding its own copy of the listing kept a drive you
 * had just left on screen, still opening it.
 *
 * The fetch THROWS on failure (the data keeps the last answer), so a list
 * that must not say "none" can tell a failure from an empty account. It runs
 * in network mode "always": it is a local IPC call that Rust answers offline,
 * and the default mode would pause it instead of letting it fail.
 *
 * Keyed by `account`, so one account's listing is never another's answer.
 */
export const sharedDriveMembershipsQueryOptions = (account: string | null) =>
  queryOptions({
    queryKey: [SHARED_DRIVE_MEMBERSHIPS_QUERY_KEY, account],
    queryFn: async () => {
      try {
        return await listMyDriveMemberships();
      } catch (err) {
        if (!isSharedDrivesUnavailable(err)) {
          console.error("Failed to load drive memberships:", err);
        }
        throw err;
      }
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    networkMode: "always",
    retry: false,
  });

/**
 * Read the drives and folders shared with this account again, after this
 * account joined or left one. Every list of them reads these two queries.
 */
export async function refreshSharedWithMe(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: [SHARED_DRIVE_MEMBERSHIPS_QUERY_KEY] }),
    queryClient.invalidateQueries({ queryKey: [MY_FOLDER_GRANTS_QUERY_KEY] }),
  ]);
}

/**
 * The drives shared WITH this account, as the server lists them.
 *
 * One query, so every surface that asks — the drive list's row badge, the
 * header mark inside an open drive — reads one answer rather than each
 * fanning out its own membership listing and drifting.
 *
 * A failure reads as the last answer, or an empty list before the first. A
 * missing membership costs a badge detail, whereas surfacing a listing error
 * would put a failure in front of someone who did not ask for this surface;
 * a feature-off server is the expected case, not an exception.
 */
export function useSharedDriveMemberships(): readonly DriveMembershipInfo[] {
  return useSharedDriveMembershipsQuery().memberships;
}

/**
 * The listing plus whether it has answered yet.
 *
 * `isSettled` matters to anything that must know whether a drive is a member
 * drive BEFORE acting on it: until the listing lands, every drive looks own,
 * and asking an owner-only endpoint about somebody else's drive earns a
 * refusal the caller then has to explain away.
 */
export function useSharedDriveMembershipsQuery(): {
  memberships: readonly DriveMembershipInfo[];
  isSettled: boolean;
} {
  const account = useAccountAddress();
  const { data, isFetched } = useQuery({
    ...sharedDriveMembershipsQueryOptions(account),
    enabled: SHARED_DRIVES_ENABLED,
  });
  return {
    memberships: data ?? EMPTY_LIST,
    // With the feature off nothing will ever be fetched, and a caller waiting
    // on `isSettled` would wait forever.
    isSettled: !SHARED_DRIVES_ENABLED || isFetched,
  };
}

/** The membership for one local drive label, or `undefined` if it is own. */
export function useSharedDriveMembership(label: string | null | undefined): {
  membership: DriveMembershipInfo | undefined;
  isSettled: boolean;
} {
  const { memberships, isSettled } = useSharedDriveMembershipsQuery();
  const membership = useMemo(
    () => (label ? memberships.find((m) => m.localLabel === label) : undefined),
    [memberships, label],
  );
  return { membership, isSettled };
}

/**
 * The membership for a drive named by its WIRE identity.
 *
 * A drive browsed without syncing it has no local label to look up, so the
 * owner + folder hash is the only handle there is.
 */
export function useSharedDriveMembershipByIdentity(
  identity: { ownerSs58: string; folderHash: string } | null | undefined,
): { membership: DriveMembershipInfo | undefined; isSettled: boolean } {
  const { memberships, isSettled } = useSharedDriveMembershipsQuery();
  const membership = useMemo(
    () =>
      identity
        ? memberships.find(
            (m) =>
              m.ownerSs58 === identity.ownerSs58 &&
              m.folderHash === identity.folderHash,
          )
        : undefined,
    [memberships, identity?.ownerSs58, identity?.folderHash],
  );
  return { membership, isSettled };
}

/**
 * Roles for the shared drives synced on this device, keyed by local label.
 *
 * Drive rows come from `sync_paths` and roles from the membership listing, so
 * this is the join that lets a row say what the viewer can do in it. The key is
 * the drive's sync label (`folderRowLabel`), which a membership carries as
 * `localLabel`. Never the folder's name: two synced folders can share one.
 */
export function useSharedDriveRoles(): ReadonlyMap<string, DriveRole> {
  const memberships = useSharedDriveMemberships();
  return useMemo(
    () => (memberships.length === 0 ? EMPTY_ROLES : rolesByLocalLabel(memberships)),
    [memberships],
  );
}

/**
 * The local labels of the shared drives synced on this device.
 *
 * The set form, for the row-by-row questions: a listing can hold rows from
 * more than one drive, so "is this row's drive mine?" is asked per row and a
 * set answers it without re-scanning the memberships each time.
 *
 * It covers only drives with a local row. A drive being browsed without
 * syncing it has no label here, and needs none — its synthetic label says it
 * is shared on its own (`isMemberDriveLabel`).
 */
export function useMemberDriveLabels(): ReadonlySet<string> {
  const memberships = useSharedDriveMemberships();
  return useMemo(
    () =>
      memberships.length === 0
        ? EMPTY_LABELS
        : new Set(memberships.map((m) => m.localLabel).filter((l): l is string => Boolean(l))),
    [memberships],
  );
}

/**
 * Labels of the drives shared with this account that it may WRITE to: an
 * Editor or Manager role on a drive that is not frozen. Both spellings of a
 * drive are in the set, its local label when synced here and its
 * `shared:<owner>~<hash>` browse label, so a row from either view is answered
 * without the caller knowing which it is. The server re-checks every write.
 */
export function useWritableMemberDriveLabels(): ReadonlySet<string> {
  const memberships = useSharedDriveMemberships();
  const { grants } = useMyFolderGrants();
  return useMemo(
    () => writableMemberDriveLabels(memberships, grants),
    [memberships, grants],
  );
}

/**
 * Labels of the drives this account MANAGES in somebody else's name
 * (Manager, not frozen). Whole drives only: a folder is never managed by
 * its holder, since Manager is not a folder role (HCFS #475).
 */
export function useManageableMemberDriveLabels(): ReadonlySet<string> {
  const memberships = useSharedDriveMemberships();
  return useMemo(() => manageableMemberDriveLabels(memberships), [memberships]);
}

export const MY_FOLDER_GRANTS_QUERY_KEY = "my-folder-grants";
const EMPTY_GRANTS: readonly MyFolderGrantInfo[] = [];

/**
 * The folders shared WITH this account (folder grants), behind the folder
 * roles flag. Off, this is empty and nothing is fetched; on a server without
 * folder grants the listing is simply empty.
 *
 * A listing that FAILED is not an empty one: `grants` stays empty (or keeps
 * the last answer), and `isError` says so, so the Shared Drives page shows
 * an error with Try again instead of "Nothing shared with you yet" until
 * the cached empty answer goes stale.
 */
export function useMyFolderGrants(): {
  grants: readonly MyFolderGrantInfo[];
  isSettled: boolean;
  /** The last ask failed and nothing is asking again. */
  isError: boolean;
  /** Ask again (the Shared Drives page's Retry). */
  refetch: () => void;
} {
  // The flag alone: inside it nothing waits on a capability.
  const enabled = FOLDER_ROLES_ENABLED;
  const account = useAccountAddress();
  const { data, isFetched, isError, isFetching, refetch } = useQuery({
    queryKey: [MY_FOLDER_GRANTS_QUERY_KEY, account],
    queryFn: async () => {
      try {
        return await listMyFolderGrants();
      } catch (err) {
        // A server without shared drives has nothing shared: a real empty.
        if (isSharedDrivesUnavailable(err)) return [] as MyFolderGrantInfo[];
        console.warn("[useMyFolderGrants] listing failed:", err);
        throw err;
      }
    },
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    // A local IPC call: run it offline too, so it fails (and says so)
    // instead of pausing with the page's skeleton up.
    networkMode: "always",
    retry: (failures) => failures < 1 && (typeof navigator === "undefined" || navigator.onLine !== false),
  });
  const retry = useCallback(() => {
    if (enabled) void refetch();
  }, [enabled, refetch]);
  return {
    grants: data ?? EMPTY_GRANTS,
    isSettled: !enabled || isFetched,
    isError: enabled && isError && !isFetching,
    refetch: retry,
  };
}

/** The folder grant a `grant:` browse label names, if this account holds it. */
export function useFolderGrantForLabel(label: string | null | undefined): {
  grant: MyFolderGrantInfo | undefined;
  isGrant: boolean;
  isSettled: boolean;
} {
  const { grants, isSettled } = useMyFolderGrants();
  const parsed = useMemo(() => parseFolderGrantLabel(label), [label]);
  const grant = useMemo(
    () =>
      parsed
        ? grants.find(
            (g) =>
              g.ownerSs58 === parsed.ownerSs58 &&
              g.folderHash === parsed.folderHash &&
              g.pathPrefix.replace(/^\/+|\/+$/g, "") === parsed.pathPrefix,
          )
        : undefined,
    [grants, parsed],
  );
  return { grant, isGrant: parsed !== null, isSettled };
}

/**
 * Whether a folder row may offer "Share folder" as a live action: always
 * inside the folder-roles flag (the server's refusal reads "coming soon"),
 * otherwise only once the server advertises folder grants (the older
 * read-only folder sharing). See `folderShareInviteOffered`.
 */
export function useFolderShareInviteOffered(): boolean {
  const caps = useAtomValue(serverCapabilitiesAtom);
  return folderShareInviteOffered(FOLDER_ROLES_ENABLED, caps);
}
