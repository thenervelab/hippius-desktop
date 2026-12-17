// "Shared with me": the drives and folders other accounts invited this one
// into, as rows of the Shared Drives page's one list. The page holds the
// memberships fetch, frames the list, draws the loading and empty states,
// and says which slice of the rows its pager is on.
//
// An unsynced row's "Sync locally" runs: folder picker (last-browse-dir
// chain) → `add_shared_drive` → the drive lands in the NORMAL lists,
// which are the management surface from then on (this section then shows
// the row as synced with its local label). A synced row deliberately has
// no actions here.

"use client";

import React, { useCallback, useMemo, useState } from "react";
import { CloudOff, Monitor } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import ConfirmationDialog from "@/components/ConfirmationDialog";
import { buildSharedDriveActions } from "./sharedDriveRowActions";
import { SHARED_DRIVES_UNAVAILABLE_COPY } from "@/components/page-sections/drive/share-dialog/shareDialogState";
import AccountLabel from "@/components/page-sections/drive/AccountLabel";
import { frozenNotice } from "@/app/lib/shared-drives/writeRefusal";
import { formatBytes } from "@/lib/utils/formatBytes";
import { formatDate } from "@/app/lib/utils/formatters/formatDate";
import DriveRow, {
  DriveRowFacts,
  fileCountLabel,
} from "@/components/page-sections/drive/folder-list/DriveRow";
import { DriveRowPill } from "@/components/page-sections/drive/folder-list/driveRowMarks";
import DriveRoleChip from "@/components/page-sections/drive/DriveRoleChip";
import {
  sharedDriveStatsKey,
  useSharedDriveStats,
} from "@/app/lib/hooks/useSharedDriveStats";
import { SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import {
  addSharedDrive,
  isSharedDrivesUnavailable,
  leaveSharedDriveByIdentity,
  type DriveMembershipInfo,
  type MyFolderGrantInfo,
} from "@/app/lib/tauri/sharedDrives";
import {
  getLastBrowseDirectory,
  saveLastBrowseDirectory,
} from "@/app/lib/utils/userPreferencesDb";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { canManageDrive, parseDriveRole } from "@/app/lib/shared-drives/roles";
import { folderGrantRowView, getMembershipRowAction } from "./sharedWithMeState";
import { type DriveMemberships } from "./useDriveMemberships";
import SharedFolderGrantRow from "./SharedFolderGrantRow";
import { makeSharedDriveLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import { useStars } from "@/app/lib/starred/useStars";
import { DriveStarMark } from "@/components/page-sections/drive/StarMark";
import { useQueryClient } from "@tanstack/react-query";
import { refreshSharedWithMe, useMyFolderGrants } from "@/app/lib/hooks/useSharedDriveRoles";
import type { ShareDriveModalTarget } from "@/app/lib/global-atoms/sharesAtoms";

interface SharedWithMeSectionProps {
  /**
   * Open a drive for browsing without syncing it here.
   *
   * The row used to offer only "Sync locally", which made looking at what
   * somebody shared conditional on copying it to this machine. Browsing needs
   * no local copy and no folder key: `/browse` authorises any member of the
   * drive and returns names and paths in plaintext.
   *
   * Omitted on surfaces with nowhere to browse to (Settings), where the row
   * stays a plain row.
   */
  onOpenDrive?: (identity: {
    ownerSs58: string;
    folderHash: string;
    displayLabel: string;
  }) => void;
  /**
   * Open the manage-access panel for a drive this account manages. The
   * target names the owner's drive when it is not synced here.
   */
  onManageAccess?: (target: ShareDriveModalTarget) => void;
  /**
   * Open a FOLDER shared with this account (folder roles), rooted at that
   * folder. Omitted where there is nowhere to browse to.
   */
  onOpenFolderGrant?: (grant: {
    ownerSs58: string;
    folderHash: string;
    pathPrefix: string;
    folderName: string;
  }) => void;
  /**
   * Fired after `add_shared_drive` succeeds with the allocated local
   * label — the parent refreshes its drive lists (and may navigate to
   * the new drive).
   */
  onDriveAdded?: (label: string) => void;
  /** The page's memberships fetch, which it also reads for its tab counts. */
  memberships: DriveMemberships;
  /**
   * Which rows to draw, as a half-open range over the drives followed by
   * the folders (the page's pager). All of them when absent.
   */
  slice?: { start: number; end: number };
}

/** Why a Leave the person confirmed did not happen; never nothing. */
const leaveProblem = (err: unknown) =>
  isSharedDrivesUnavailable(err) ? SHARED_DRIVES_UNAVAILABLE_COPY : errorMessage(err);

export function SharedWithMeSection({
  onDriveAdded,
  onOpenDrive,
  onManageAccess,
  onOpenFolderGrant,
  memberships: { data, markUnavailable },
  slice,
}: SharedWithMeSectionProps) {
  const queryClient = useQueryClient();
  // Folders shared with this account: only once folder roles are on (the
  // hook fetches nothing otherwise), each its own row below the drives.
  const { grants: folderGrants } = useMyFolderGrants();
  const [leaveGrant, setLeaveGrant] = useState<MyFolderGrantInfo | null>(null);
  // The row whose add_shared_drive call is in flight, keyed by
  // `${ownerSs58}:${folderHash}` (the membership's wire identity).
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // Leaving is irreversible from this surface, so it goes through the app's
  // confirm dialog rather than straight off a menu item.
  const [leaveTarget, setLeaveTarget] = useState<DriveMembershipInfo | null>(null);
  // Size and counts live only on the OWNER's listing; the membership rows
  // carry none. Hooks run before the view's early returns, so the owners are
  // read off whatever the fetch currently holds.
  const owners = useMemo(
    () =>
      data.kind === "ready" ? data.memberships.map((m) => m.ownerSs58) : [],
    [data],
  );
  const statsByDrive = useSharedDriveStats(owners);
  // Star / Unstar a drive shared with this account: its browse label names
  // the owner's drive whether or not it is synced here.
  const starLabels = useMemo(
    () => (data.kind === "ready" ? data.memberships.map((m) => makeSharedDriveLabel(m)) : []),
    [data],
  );
  const { isDriveStarred, toggleDrive } = useStars(starLabels);

  /**
   * Leave by WIRE identity, not by local label: a drive listed here may never
   * have been synced to this machine, and the label-keyed command resolves a
   * `sync_paths` row that does not exist.
   */
  const leaveDrive = useCallback(
    async (membership: DriveMembershipInfo) => {
      try {
        await leaveSharedDriveByIdentity(membership.ownerSs58, membership.folderHash);
        toast.success(`Left "${membership.displayLabel}"`);
        // The shared queries, not just this list: a drive left here must
        // also go from every other list and badge that reads them.
        await refreshSharedWithMe(queryClient);
      } catch (err) {
        toast.error(`Could not leave the drive: ${leaveProblem(err)}`);
      }
    },
    [queryClient],
  );

  const syncLocally = useCallback(
    async (membership: DriveMembershipInfo) => {
      const key = `${membership.ownerSs58}:${membership.folderHash}`;
      try {
        const defaultPath = await getLastBrowseDirectory();
        const picked = await openDialog({
          directory: true,
          multiple: false,
          title: `Select where to sync "${membership.displayLabel}"`,
          defaultPath,
        });
        if (typeof picked !== "string") return;
        await saveLastBrowseDirectory(picked);

        setBusyKey(key);
        const result = await addSharedDrive(
          membership.ownerSs58,
          membership.folderHash,
          picked,
          membership.displayLabel,
        );
        toast.success(`Started syncing "${result.label}"`);
        onDriveAdded?.(result.label);
        await refreshSharedWithMe(queryClient);
      } catch (err) {
        if (isSharedDrivesUnavailable(err)) {
          markUnavailable();
        } else {
          // Verbatim: a Validation refusal names the existing label/path
          // ("already set up as ..."), which is exactly what the user
          // needs to find the drive.
          toast.error(errorMessage(err));
        }
      } finally {
        setBusyKey(null);
      }
    },
    [onDriveAdded, queryClient, markUnavailable],
  );

  /**
   * Leaving a folder removes this account's access to the drive's granted
   * folders (the server's member DELETE clears every grant on that drive).
   */
  const leaveFolderGrant = async (grant: MyFolderGrantInfo) => {
    try {
      await leaveSharedDriveByIdentity(grant.ownerSs58, grant.folderHash);
      toast.success(`Left "${folderGrantRowView(grant).folderName}"`);
      await refreshSharedWithMe(queryClient);
    } catch (err) {
      toast.error(`Could not leave the folder: ${leaveProblem(err)}`);
    }
  };

  const memberships = data.kind === "ready" ? data.memberships : [];
  if (!SHARED_DRIVES_ENABLED || memberships.length + folderGrants.length === 0) return null;
  // Drives first, then folders, as one sequence the page's pager windows.
  const inSlice = (index: number) =>
    !slice || (index >= slice.start && index < slice.end);
  const shownMemberships = memberships.filter((_, i) => inSlice(i));
  const shownGrants = folderGrants.filter((_, i) => inSlice(memberships.length + i));

  const rows = (
    <div className="divide-y divide-drive-border">
      {shownMemberships.map((membership) => {
        const key = `${membership.ownerSs58}:${membership.folderHash}`;
        const action = getMembershipRowAction(membership);
        const role = parseDriveRole(membership.role);
        // A Manager manages this drive for its owner, from here as from
        // inside it. A Viewer or an Editor gets the role and Leave.
        const canManage = canManageDrive({ isOwner: false, role });
        const manageTarget: ShareDriveModalTarget = {
          // A synced drive resolves by its local label; one that is not
          // names its wire identity instead.
          label: action.kind === "synced" ? action.localLabel : membership.displayLabel,
          folderName: membership.displayLabel,
          ...(action.kind === "synced"
            ? {}
            : { ownerSs58: membership.ownerSs58, folderHash: membership.folderHash }),
        };
        const manage = canManage && onManageAccess ? () => onManageAccess(manageTarget) : undefined;
        const stats = statsByDrive.get(sharedDriveStatsKey(membership));
        const open = onOpenDrive
          ? () =>
              onOpenDrive({
                ownerSs58: membership.ownerSs58,
                folderHash: membership.folderHash,
                displayLabel: membership.displayLabel,
              })
          : undefined;
        const starLabel = makeSharedDriveLabel(membership);
        return (
          <DriveRow
            key={key}
            name={membership.displayLabel}
            onThisComputer={action.kind === "synced"}
            dimmed={membership.frozen}
            onOpen={open}
            marks={
              <>
                <DriveStarMark label={starLabel} />
                {action.kind === "synced" ? (
                  <DriveRowPill icon={Monitor}>Synced here</DriveRowPill>
                ) : (
                  <DriveRowPill icon={CloudOff}>Not synced here</DriveRowPill>
                )}
                {/* The console's role chip, ported verbatim: colour
                    carries the same ordering the roles do, so a list can
                    be read for access at a glance. */}
                <DriveRoleChip role={role} />
                {membership.frozen && (
                  <DriveRowPill title={frozenNotice(membership.frozenUntil)}>Frozen</DriveRowPill>
                )}
              </>
            }
            // A drive whose owner's listing has not come back is UNKNOWN, not
            // empty. "0 B · 0 files" would claim the drive is empty when
            // nobody successfully asked, so an absent entry shows nothing.
            facts={
              stats && (
                <DriveRowFacts
                  size={{ text: formatBytes(stats.totalBytes) }}
                  files={{ text: fileCountLabel(stats.fileCount) }}
                  // The wire is seconds.
                  date={
                    stats.updatedAt > 0 ? { text: formatDate(new Date(stats.updatedAt * 1000)) } : undefined
                  }
                />
              )
            }
            detail={
              <>
                <span className="shrink-0">Shared by</span>
                <AccountLabel ss58={membership.ownerSs58} name={membership.ownerName} />
                {/* Zero and absent both draw nothing, never fake "0 members"
                    off a missing count (console OwnerCell parity). */}
                {membership.memberCount ? (
                  <span className="shrink-0 whitespace-nowrap">
                    · {membership.memberCount}{" "}
                    {membership.memberCount === 1 ? "member" : "members"}
                  </span>
                ) : null}
              </>
            }
            // A manager's likely next action, so it is on the row as well as
            // in the menu. Not conditional on a local copy: the manage calls
            // address the drive by its wire identity.
            action={
              manage && (
                <Button variant="secondary" size="mini" onClick={manage}>
                  Manage access
                </Button>
              )
            }
            menuItems={buildSharedDriveActions({
              membership,
              role,
              isSynced: action.kind === "synced",
              busy: busyKey !== null,
              onOpen: open,
              onSyncLocally: () => void syncLocally(membership),
              onManageAccess: manage,
              onLeave: () => setLeaveTarget(membership),
              star: {
                starred: isDriveStarred(starLabel),
                onToggle: () => void toggleDrive(starLabel, membership.displayLabel),
              },
            })}
          />
        );
      })}
      {shownGrants.map((grant) => {
        const view = folderGrantRowView(grant);
        return (
          <SharedFolderGrantRow
            key={view.key}
            grant={grant}
            onOpen={
              onOpenFolderGrant
                ? () =>
                    onOpenFolderGrant({
                      ownerSs58: grant.ownerSs58,
                      folderHash: grant.folderHash,
                      pathPrefix: view.path,
                      folderName: view.folderName,
                    })
                : undefined
            }
            onLeave={() => setLeaveGrant(grant)}
          />
          );
      })}
    </div>
  );

  const dialogs = (
    <>
      <ConfirmationDialog
        open={leaveGrant !== null}
        onClose={() => setLeaveGrant(null)}
        onBack={() => setLeaveGrant(null)}
        onConfirm={() => {
          const target = leaveGrant;
          setLeaveGrant(null);
          if (target) void leaveFolderGrant(target);
        }}
        heading="Leave shared folder"
        confirmVariant="destructive"
        button="Leave folder"
        text={`Leave "${leaveGrant ? folderGrantRowView(leaveGrant).folderName : ""}"?`}
        helperText="You lose access to it, and to any other folder of the same drive shared with you. The owner can invite you again."
      />

      <ConfirmationDialog
        open={leaveTarget !== null}
        onClose={() => setLeaveTarget(null)}
        onBack={() => setLeaveTarget(null)}
        onConfirm={() => {
          const target = leaveTarget;
          setLeaveTarget(null);
          if (target) void leaveDrive(target);
        }}
        heading="Leave shared drive"
        confirmVariant="destructive"
        button="Leave drive"
        text={`Leave "${leaveTarget?.displayLabel ?? ""}"?`}
        helperText="You lose access to its files. Anything already downloaded to this computer stays, and the owner can invite you again."
      />
    </>
  );

  return (
    <>
      {shownMemberships.length + shownGrants.length > 0 ? rows : null}
      {dialogs}
    </>
  );
}
