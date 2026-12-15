// Typed wrappers around the Rust shared-drive IPC commands.
//
// The Rust source of truth lives at `src-tauri/src/shared_drives/`.
// This file is the only place in the FE that talks to those commands (the
// `shares.ts` convention), so swapping the wire shape is a one-file change.
//
// Feature-off servers: the shared-drive routes are mounted only under
// `HCFS_FEATURE_SHARED_DRIVES=1`; against a feature-off server the backend
// maps the unmounted routes to `NotReady(SHARED_DRIVES_UNAVAILABLE)`.
// Callers MUST match that subkind explicitly via
// {@link isSharedDrivesUnavailable} and hide/degrade the surface — never
// toast it as an error. `isExpectedNoSessionError` silences `NotReady`
// generally, so relying on generic error handling would swallow it without
// the surface reacting.

import { Channel, invoke } from "@tauri-apps/api/core";
import type { DriveRole } from "@/app/lib/shared-drives/roles";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";

/**
 * Result of a successful invite mint. The URL embeds the invite token (path)
 * and the folder-key entropy (`#k=` fragment) — Rust assembles it and neither
 * secret exists anywhere else, so treat the whole URL as a drive-access
 * capability: copy it for the user, never persist or log it.
 */
export interface DriveInviteLink {
  inviteUrl: string;
  /** The server's id for the new invite, so it can be revoked right away. */
  inviteId: string;
  /**
   * What was actually sent, after Rust applied its defaults and the manager
   * and folder caps. The Share dialog describes the new link from these, so
   * it never quotes a lifetime or a uses count the server was not asked for.
   */
  role: DriveRole;
  expiresInSecs: number;
  /** 1 for a folder or a manager link. */
  maxUses: number;
}

/** One row of the owner-side members table. */
export interface DriveMemberInfo {
  memberSs58: string;
  role: string;
  /** RFC 3339 timestamp of when the member joined. */
  createdAt: string;
  /** Display name (hcfs #455); absent when unknown. */
  memberName?: string;
  /** Email, only for owner/managers of the same drive. */
  memberEmail?: string;
}

/**
 * One drive shared WITH this account (a "Shared with me" row).
 *
 * `syncedLocally`/`localLabel` are joined in Rust against the local
 * `sync_paths` member rows, so the FE routes an already-synced row to the
 * drive (`localLabel` names it in the normal lists) instead of offering
 * "Sync locally" a second time. `localLabel` is `null` exactly when
 * `syncedLocally` is `false`.
 */
export interface DriveMembershipInfo {
  ownerSs58: string;
  /** Owner display name (hcfs #455); absent when unknown. */
  ownerName?: string;
  folderHash: string;
  displayLabel: string;
  role: string;
  /** RFC 3339 timestamp of when the membership was granted. */
  createdAt: string;
  syncedLocally: boolean;
  localLabel: string | null;
  /**
   * People on this drive (owner excluded). Omit / undefined means unknown —
   * never draw "0 members" from absence.
   */
  memberCount?: number;
  /** Owner account limited: uploads refused. */
  frozen?: boolean;
  frozenUntil?: string | null;
}

/** Result of {@link addSharedDrive}: the local drive label actually
 * allocated (`displayLabel` suffixed on collision, e.g. `team-docs-2`). */
export interface AddSharedDriveResult {
  label: string;
}

/**
 * Mint an invite link for a drive this account owns or manages. `label` is
 * the local drive label; a Manager names the owner's drive with `target`.
 *
 * Omitted options fall through to the RUST policy defaults (7 days / 50
 * uses — `shared_drives/commands.rs::resolve_invite_policy`), so the
 * invite policy holds for every IPC caller, not just this wrapper. The
 * modal's expiry preset row is a display concern only
 * (`shareDriveModalState.ts::DEFAULT_INVITE_TTL_SECS`).
 */
/**
 * Which drive a manage call addresses when there is no local label.
 *
 * A manager may hold a drive they never synced here; the label-keyed path
 * resolves a `sync_paths` row such a drive does not have, and the lenient
 * fallback then answers with THIS account's namespace. Naming the wire
 * identity is how those calls address the right drive.
 */
export interface DriveTarget {
  ownerSs58?: string | null;
  folderHash?: string | null;
}

/** The identity args every manage IPC accepts, normalised to nulls. */
function targetArgs(target?: DriveTarget) {
  return {
    ownerSs58: target?.ownerSs58 ?? null,
    folderHash: target?.folderHash ?? null,
  };
}

export async function createDriveInvite(
  label: string,
  opts?: {
    expiresInSecs?: number;
    maxUses?: number;
    role?: DriveRole;
    target?: DriveTarget;
  },
): Promise<DriveInviteLink> {
  return invoke<DriveInviteLink>("create_drive_invite", {
    label,
    expiresInSecs: opts?.expiresInSecs,
    maxUses: opts?.maxUses,
    role: opts?.role,
    ...targetArgs(opts?.target),
  });
}

/**
 * Mint a FOLDER invite link: one person, one folder, at most 30 days. A
 * separate command from {@link createDriveInvite} on purpose: the folder is
 * required, and Rust refuses an empty one before anything is sent, so sharing
 * a folder can never come back as a whole-drive invite.
 *
 * Refusals to match (structured, never by message): the folder coming-soon
 * kinds ({@link isFolderInvitesUnavailable},
 * {@link isFolderEditorInvitesUnavailable}) and the plan gate
 * ({@link isSharedDrivesNotEntitled}).
 */
export async function createFolderInvite(
  label: string,
  pathPrefix: string,
  opts?: {
    expiresInSecs?: number;
    role?: Exclude<DriveRole, "manager">;
    target?: DriveTarget;
  },
): Promise<DriveInviteLink> {
  return invoke<DriveInviteLink>("create_folder_invite", {
    label,
    pathPrefix,
    expiresInSecs: opts?.expiresInSecs,
    role: opts?.role,
    ...targetArgs(opts?.target),
  });
}

/** List the members of an OWN drive. */
export async function listDriveMembers(
  label: string,
  target?: DriveTarget,
): Promise<DriveMemberInfo[]> {
  return invoke<DriveMemberInfo[]>("list_drive_members", {
    label,
    ...targetArgs(target),
  });
}

/** A whole-drive member, as the Share dialog lists them. */
export interface ShareAccessMember {
  memberSs58: string;
  role: string;
  memberName?: string;
  memberEmail?: string;
  /** This account: its own role is never changed from here. */
  isYou: boolean;
}

/** Someone holding a grant on the shared folder, or on a folder around it. */
export interface ShareAccessHolder {
  memberSs58: string;
  /** `reader` or `writer`. */
  role: string;
  /** The grant's folder: the shared one, or a folder it sits inside. */
  pathPrefix: string;
  memberName?: string;
  memberEmail?: string;
  /** Other folders on the drive they hold; removing them removes those too. */
  otherFolderCount: number;
}

/**
 * Everyone with access to a drive or one folder of it, folded in Rust
 * (`list_share_access`): who owns it, who is in it, and the emailed
 * invitations still waiting for this drive or folder.
 */
export interface ShareAccess {
  ownerSs58: string;
  ownerIsYou: boolean;
  /**
   * This account may change who has access: the owner, or a whole-drive
   * Manager (Rust's `manages_drive`). Everyone else sees the rows read only.
   */
  canManage: boolean;
  /** Whole-drive members; empty for a folder. */
  members: ShareAccessMember[];
  /** Folder holders; empty for a drive. */
  folderHolders: ShareAccessHolder[];
  /** Live emailed invitations for exactly this drive or folder. */
  pendingInvites: DriveInviteInfo[];
  /** People with whole-drive access (they can open any folder too). */
  driveMemberCount: number;
  /** Whether the drive has room for one more person, decided in Rust. */
  capacity: DriveCapacity;
  /**
   * Everyone already on the drive by address, trimmed and lowercased by
   * Rust. On a full drive an email to one of them takes no new place.
   */
  emailsWithAccess: string[];
}

/**
 * How full a shared drive is (Rust's `shared_drives::capacity`). The owner
 * is never counted and pending invitations do not count, as on the server.
 * `full` is the verdict to render; never recompute it from the numbers.
 */
export interface DriveCapacity {
  /** People the drive may hold, or null when the app cannot tell. */
  memberLimit: number | null;
  /** People on the drive now. */
  people: number;
  /** Inviting one more person would end at the server's refusal. */
  full: boolean;
}

/**
 * Who has access, for the Share dialog. `pathPrefix` present (even empty)
 * means a folder; Rust refuses an empty one rather than list the drive.
 */
export async function listShareAccess(
  label: string,
  pathPrefix: string | null,
  target?: DriveTarget,
): Promise<ShareAccess> {
  return invoke<ShareAccess>("list_share_access", {
    label,
    pathPrefix,
    ...targetArgs(target),
  });
}

/** A whole-drive member in the Manage access panel. */
export interface AccessPanelMember extends ShareAccessMember {
  /** RFC 3339 join time. */
  createdAt: string;
}

/** A folder holder in the Manage access panel, with every folder they hold. */
export interface AccessPanelHolder {
  memberSs58: string;
  memberName?: string;
  memberEmail?: string;
  isYou: boolean;
  /** `reader` or `writer`, of the grant named by `pathPrefix`. */
  role: string;
  /** The folder the row is tagged with (see `access_panel.rs`). */
  pathPrefix: string;
  /** Every folder they hold on this drive, sorted. */
  folders: string[];
}

/** An emailed invitation still waiting, as the panel lists it. */
export interface AccessPanelInvite extends DriveInviteInfo {
  /** Seconds until it expires, counted in Rust; null for an unreadable date. */
  expiresInSecs: number | null;
}

/** Why a link does or does not work, decided in Rust. */
export type AccessPanelLinkStatus = "active" | "revoked" | "expired" | "used_up";

/** One link invite in the panel. */
export interface AccessPanelLink {
  inviteId: string;
  role: string;
  /** The folder of a folder link; absent for a whole-drive link. */
  pathPrefix?: string;
  /** Who made it; empty when the server has no provenance for it. */
  mintedBy: string;
  mintedByName?: string;
  mintedByYou: boolean;
  useCount: number;
  maxUses: number;
  singleUse: boolean;
  /** 0 to 100. */
  usagePercent: number;
  status: AccessPanelLinkStatus;
  expiresAt: string;
  neverExpires: boolean;
  /** Seconds left on an active, expiring link; null otherwise. */
  expiresInSecs: number | null;
  /**
   * The full link when it opened here. A drive-access capability: copy it,
   * never show the part after `#`, never log it.
   */
  inviteUrl?: string;
  /** A sealed copy exists, so the row has a link field. */
  linkAvailable: boolean;
  /**
   * An old `#k=` link (it carries the key itself) that Replace can swap for
   * a `#i=` link-secret one (hcfs#686). Rust decides; the row shows the
   * "Old invite link" badge and the Replace action on exactly this.
   */
  replaceable?: boolean;
}

/**
 * Everything the Manage access panel shows, folded in Rust
 * (`list_access_panel`, `shared_drives/access_panel.rs`).
 */
export interface AccessPanel {
  ownerSs58: string;
  ownerIsYou: boolean;
  /** `owner`, a member role, or a folder grant role; null when unknown. */
  yourRole: string | null;
  /** Owner or Manager. */
  canManage: boolean;
  /** Whole-drive members, you first. A folder panel lists them too. */
  members: AccessPanelMember[];
  folderHolders: AccessPanelHolder[];
  pendingInvites: AccessPanelInvite[];
  /** Links that still work. */
  links: AccessPanelLink[];
  /** Links that no longer work: expired, used up or revoked. */
  inactiveLinks: AccessPanelLink[];
  /** Working links exist that only the unlock password can show. */
  linksLocked: boolean;
  driveMemberCount: number;
}

/**
 * The Manage access panel's data for a drive, or for one folder of it when
 * `pathPrefix` is present.
 */
export async function listAccessPanel(
  label: string,
  pathPrefix: string | null,
  target?: DriveTarget,
): Promise<AccessPanel> {
  return invoke<AccessPanel>("list_access_panel", {
    label,
    pathPrefix,
    ...targetArgs(target),
  });
}

/** One folder grant on a drive (owner/manager view). */
export interface DriveFolderGrantInfo {
  memberSs58: string;
  pathPrefix: string;
  role: string;
  createdAt: string;
  memberName?: string;
  memberEmail?: string;
}

/**
 * Folder grants on a drive this account owns or manages. Empty when the
 * server does not advertise `folder_grants`.
 */
export async function listDriveFolderGrants(
  label: string,
  target?: DriveTarget,
): Promise<DriveFolderGrantInfo[]> {
  return invoke<DriveFolderGrantInfo[]>("list_drive_folder_grants", {
    label,
    ...targetArgs(target),
  });
}

/** A holder's folders after a replace, as the server stored them. */
export interface ReplacedFolderGrants {
  memberSs58: string;
  pathPrefixes: string[];
  /** The stored role for each entry of `pathPrefixes`, same order. */
  roles: string[];
}

/**
 * Replace the folders a grant holder may reach: add folders or narrow to
 * fewer. `role` applies only to folders this call ADDS (Viewer when omitted);
 * a folder they already hold keeps its role. Removing every grant is
 * {@link removeDriveMember} instead.
 *
 * Refusals to match (structured): {@link isFolderEditorInvitesUnavailable}
 * for an Editor folder while the server has writer grants off, and
 * {@link isFolderInvitesUnavailable} when folder grants are off.
 */
export async function replaceFolderGrants(
  label: string,
  memberSs58: string,
  pathPrefixes: string[],
  opts?: {
    role?: Exclude<DriveRole, "manager">;
    target?: DriveTarget;
  },
): Promise<ReplacedFolderGrants> {
  return invoke<ReplacedFolderGrants>("replace_folder_grants", {
    label,
    memberSs58,
    pathPrefixes,
    role: opts?.role ?? null,
    ...targetArgs(opts?.target),
  });
}

/**
 * Remove a member from an OWN drive (revocation of access — the member's
 * drive surfaces the revoked state on its next sync cycle).
 */
export async function removeDriveMember(
  label: string,
  memberSs58: string,
  target?: DriveTarget,
): Promise<void> {
  await invoke<void>("remove_drive_member", {
    label,
    memberSs58,
    ...targetArgs(target),
  });
}

/**
 * Change a member's role on an OWN drive.
 *
 * The new role binds on the member's very next request, so nothing here has
 * to warn about propagation. Two refusals come back as `Validation` and are
 * worth surfacing verbatim: targeting yourself (a manager leaves rather than
 * demoting themself) and a role outside the server's vocabulary.
 *
 * A downward change is sticky: the server revokes the invite that admitted
 * the member when that link still outranks the new role, and demoting a
 * manager revokes every live invite they minted, so a spare link cannot
 * re-escalate them.
 */
export async function changeDriveMemberRole(
  label: string,
  memberSs58: string,
  role: DriveRole,
  target?: DriveTarget,
): Promise<void> {
  await invoke<void>("change_drive_member_role", {
    label,
    memberSs58,
    role,
    ...targetArgs(target),
  });
}

/** One live invite for a drive, as the server lists it. */
export interface DriveInviteInfo {
  /**
   * The blake3 hash of the token, never the token. The server cannot hand
   * back a link, which is why revoking by id is the only way to kill an
   * invite whose link the caller no longer holds.
   */
  inviteId: string;
  role: string;
  /**
   * Who minted it: the owner, or a manager they delegated to. Empty for
   * invites the server has no provenance for.
   */
  mintedBy: string;
  /** Minter display name (hcfs #455); absent when unknown. */
  mintedByName?: string;
  expiresAt: string;
  maxUses: number;
  useCount: number;
  revoked: boolean;
  valid: boolean;
  createdAt: string;
  /**
   * Full invite URL when Rust opened the row's sealed token under the drive
   * key. Treat as a drive-access capability: copy for the user, never log.
   * Absent when there is no blob, the invite is dead, or open failed.
   */
  inviteUrl?: string;
  /**
   * True when the listing carried a sealed blob for a still-valid invite.
   * The Links tab shows the link field; `inviteUrl` fills it or the locked
   * stand-in when absent.
   */
  linkAvailable?: boolean;
  /**
   * How the link carries its key (hcfs#686): `envelope` (`#i=` link secret),
   * `legacy` (`#k=`, the key itself) or `email`. Absent from older servers.
   */
  linkFormat?: "envelope" | "legacy" | "email";
  /** An old `#k=` link that `replaceDriveInvite` can swap for a `#i=` one. */
  replaceable?: boolean;
  /**
   * Folder of a folder invite; absent for a whole-drive invite. The Links
   * tab must show it, or a folder invite reads as access to everything.
   */
  pathPrefix?: string;
  /** Where a MAILED invitation was sent; absent on a link invite. */
  recipientEmail?: string;
  /**
   * How far a mailed invitation has got. `sent`: waiting for the recipient to
   * open it. `awaiting_seal`: opened, waiting for an owner or manager to
   * approve. `sealed`: approved, waiting for them to join. Absent on a link.
   */
  emailStatus?: EmailInviteStatus;
  /** The account that claimed a mailed invitation, once it was opened. */
  requesterSs58?: string;
  /**
   * Where an `awaiting_seal` row stands for this device, decided in Rust
   * (`shared_drives::invite_trust`). Absent on other rows.
   */
  sealState?: InviteSealState;
  /**
   * What the row's Approve offers and says, decided in Rust
   * (`invite_trust::approval_view`). Present on every `awaiting_seal` row;
   * the panel draws it and never works it out.
   */
  approval?: InviteApproval;
  /**
   * Fingerprint of the key Approve would seal to (`"1a2b 3c4d 5e6f 7a8b"`),
   * shown next to the requester's full address so it can be checked with
   * them. The console shows the same string for the same key.
   */
  requesterKeyFingerprint?: string;
}

export type EmailInviteStatus = "sent" | "awaiting_seal" | "sealed";

/**
 * `joins-automatically`: this device sent it and delivers it on its own.
 * `needs-approval`: a checked key; Approve is one click.
 * `key-changed`: not the key or account this device trusted or delivered
 * to before.
 * `waiting-for-key`: the key is not signed.
 * `scope-mismatch`: listed for another drive or folder than it was sent
 * for; never approved.
 * `unknown`: this computer could not check the key just now.
 * What each one offers comes on the row's `approval`.
 */
export type InviteSealState =
  | "joins-automatically"
  | "needs-approval"
  | "key-changed"
  | "waiting-for-key"
  | "scope-mismatch"
  | "unknown";

/** An opened invitation's Approve, as Rust decided it. */
export interface InviteApproval {
  /** Approve is offered. */
  approvable: boolean;
  /** Approve asks "Approve anyway?" first. */
  needsAcknowledgement: boolean;
  /** The row's stage words, e.g. "Opened · needs your approval". */
  stage: string;
  /** A warning under the requester's key, or why it can't be approved. */
  note?: string;
  /** The "Approve anyway?" step's detail. */
  acknowledgeDetail?: string;
}

/** The live invites for an OWN drive. */
export async function listDriveInvites(
  label: string,
  target?: DriveTarget,
): Promise<DriveInviteInfo[]> {
  return invoke<DriveInviteInfo[]>("list_drive_invites", {
    label,
    ...targetArgs(target),
  });
}

/**
 * What one drive row needs to know about its own sharing, folded in Rust.
 * See `shared_drives/commands.rs::fold_drive_sharing` for the rule.
 */
export interface DriveSharingSummary {
  label: string;
  /** Whole-drive members. Folder holders are the folder's, not the drive's. */
  memberCount: number;
  /** Whole-drive invite links that can still admit someone. */
  liveInviteCount: number;
  /** Every whole-drive invite the server still lists, lapsed ones included. */
  totalInviteCount: number;
}

/**
 * Sharing state for every OWN drive in `labels`, in one round-trip.
 *
 * A drive whose listings both failed is ABSENT from the result rather than
 * failing the call, and a label that is not an own drive is skipped; the
 * caller treats absence as "unknown", never as "not shared".
 */
export async function listOwnedDriveSharing(
  labels: readonly string[],
): Promise<DriveSharingSummary[]> {
  return invoke<DriveSharingSummary[]>("list_owned_drive_sharing", {
    labels: [...labels],
  });
}

/**
 * One folder of an own drive that is shared on its own. See
 * `shared_drives/commands.rs::fold_folder_sharing` for the rule.
 */
export interface FolderSharingSummary {
  /** Drive-relative folder, no surrounding `/`, NFC. */
  path: string;
  /** People holding a grant on exactly this folder. */
  holderCount: number;
  /** A folder invite for exactly this folder is listed, live or spent. */
  hasInvite: boolean;
}

/**
 * The folders of ONE own drive that are shared on their own. Asked only for
 * the drive being browsed, never fanned out over the drive list.
 */
export async function listOwnedFolderSharing(
  label: string,
): Promise<FolderSharingSummary[]> {
  return invoke<FolderSharingSummary[]>("list_owned_folder_sharing", { label });
}

/**
 * Revoke one invite for an OWN drive.
 *
 * Succeeds on a 404 as well: malformed, unknown, another drive's and
 * already-revoked ids all answer the same plain 404, so a failure is never
 * proof the invite existed — and "gone" is the state the caller asked for
 * either way.
 */
export async function revokeDriveInvite(
  label: string,
  inviteId: string,
  target?: DriveTarget,
): Promise<void> {
  await invoke<void>("revoke_drive_invite", {
    label,
    inviteId,
    ...targetArgs(target),
  });
}

/** A replaced invite link and whether the old one was turned off. */
export interface InviteReplaceOutcome {
  /** The new `#i=` link. A drive-access capability: copy it, never log it. */
  link: DriveInviteLink;
  /** False when the old link could not be revoked and still works. */
  oldInviteRevoked: boolean;
}

/**
 * Replace an old `#k=` invite link with one that keeps the key off the URL
 * (hcfs#686): same drive or folder, same role, the time and uses the old one
 * had left. Rust revokes the old link after the new one is stored.
 */
export async function replaceDriveInvite(
  label: string,
  inviteId: string,
  target?: DriveTarget,
): Promise<InviteReplaceOutcome> {
  return invoke<InviteReplaceOutcome>("replace_drive_invite", {
    label,
    inviteId,
    ...targetArgs(target),
  });
}

/**
 * Size, file count and last-changed for one drive shared with this account.
 *
 * A drive whose owner's listing did not come back is ABSENT from the result,
 * never present with zeroes — an unknown size is not a zero, and a row that
 * renders one as "0 B" claims a drive is empty when nobody asked successfully.
 */
export interface SharedDriveStats {
  ownerSs58: string;
  folderHash: string;
  fileCount: number;
  totalBytes: number;
  /** Server-side last-change time, Unix SECONDS. */
  updatedAt: number;
}

/**
 * Stats for the drives shared with this account, by owner.
 *
 * The membership listing carries no counts, so only the owner's folder
 * listing has them. One request per distinct owner, not per drive.
 */
export async function listSharedDriveStats(
  owners: readonly string[],
): Promise<SharedDriveStats[]> {
  return invoke<SharedDriveStats[]>("list_shared_drive_stats", {
    owners: [...owners],
  });
}

/** List the drives shared WITH this account. */
export async function listMyDriveMemberships(): Promise<DriveMembershipInfo[]> {
  return invoke<DriveMembershipInfo[]>("list_my_drive_memberships");
}

/**
 * Leave a shared drive: delete this account's membership server-side, then
 * remove the local member drive (files on disk stay, like removing an own
 * drive). Fails whole with `SHARED_DRIVES_UNAVAILABLE` on a feature-off
 * server — the caller's escape hatch is the plain remove flow
 * (`removeSyncPath`), offered deliberately by the surface rather than
 * guessed at here.
 */
export async function leaveSharedDrive(label: string): Promise<void> {
  await invoke<void>("leave_shared_drive", { label });
}

/**
 * Leave a shared drive named by its WIRE identity.
 *
 * The label-keyed {@link leaveSharedDrive} resolves a local `sync_paths` row,
 * which a drive browsed but never synced here does not have. Membership is
 * server-side and does not depend on a local copy, so this works either way
 * and removes the local drive too when one exists.
 */
export async function leaveSharedDriveByIdentity(
  ownerSs58: string,
  folderHash: string,
): Promise<void> {
  await invoke<void>("leave_shared_drive_by_identity", { ownerSs58, folderHash });
}

/**
 * Sync a drive that was shared with this account into `localPath`.
 * Idempotent per wire identity: a re-add repairs the existing local slot,
 * and a healthy install at a different path refuses as `Validation` naming
 * the existing label/path — surface that message verbatim.
 */
export async function addSharedDrive(
  ownerSs58: string,
  folderHash: string,
  localPath: string,
  displayLabel: string,
): Promise<AddSharedDriveResult> {
  return invoke<AddSharedDriveResult>("add_shared_drive", {
    ownerSs58,
    folderHash,
    localPath,
    displayLabel,
  });
}

/**
 * Structural match for the feature-off-server refusal. Surfaces that hit it
 * must hide or quietly degrade — never toast — because the server simply
 * has not rolled the feature out yet.
 */
export function isSharedDrivesUnavailable(error: unknown): boolean {
  return isNotReady(error, "SHARED_DRIVES_UNAVAILABLE");
}

/**
 * Structural match for the mint plan gate: the server refused to mint a
 * shared-drive invite because the owner's plan is not Plus/Max/Scale. Owners
 * hitting this get an upgrade prompt (never a generic auth toast); joining is
 * never gated, so only the mint path raises it.
 */
export function isSharedDrivesNotEntitled(error: unknown): boolean {
  return isNotReady(error, "SHARED_DRIVES_NOT_ENTITLED");
}

/** What `email_drive_invite` answers. */
export interface EmailInviteResult {
  inviteId: string;
}

/**
 * The session has no key loaded (Rust's `NoEncryptionKey`): an action that
 * needs the drive key, like sending an emailed invite, was refused before
 * anything was sent. Run the unlock and try again.
 */
export function isSessionLocked(error: unknown): boolean {
  return isNotReady(error, "NO_ENCRYPTION_KEY");
}

/**
 * Invite `email` into a drive and have the server send the invitation.
 *
 * Viewer or Editor only (a Manager invite has to be a link), single use,
 * between one hour and thirty days; Rust refuses anything else by name.
 * Returns the new invite's id (the token exists only in the mail). The key
 * reaches the recipient once they open it, from this app while it runs, or
 * through Approve. A locked session is refused before anything is sent
 * ({@link isSessionLocked}): unlock, then send again.
 */
export async function emailDriveInvite(
  label: string,
  email: string,
  opts?: {
    /**
     * Manager on a whole drive only: Rust refuses it on a folder and holds
     * it to the server's single use, 24-hour cap.
     */
    role?: DriveRole;
    expiresInSecs?: number;
    target?: DriveTarget;
    /**
     * A folder to invite into. The server refuses to mail a folder invite
     * for now, which comes back as {@link isFolderEmailInvitesUnavailable}.
     */
    pathPrefix?: string;
  },
): Promise<EmailInviteResult> {
  return invoke<EmailInviteResult>("email_drive_invite", {
    label,
    email,
    role: opts?.role ?? null,
    expiresInSecs: opts?.expiresInSecs ?? null,
    pathPrefix: opts?.pathPrefix ?? null,
    ...targetArgs(opts?.target),
  });
}

/**
 * Whether this server can send invitations by email, asked without sending
 * one. A HINT only: the option is always offered, and `false` lets the dialog
 * say "coming soon" before the user types an address.
 */
export async function emailInvitesAvailable(
  label: string,
  target?: DriveTarget,
): Promise<boolean> {
  return invoke<boolean>("email_invites_available", {
    label,
    ...targetArgs(target),
  });
}

/**
 * Approve a mailed invitation that is `awaiting_seal`: Rust re-reads the row,
 * checks the recipient's key itself, seals the drive key to it and posts it.
 * `already_sealed` means somebody approved it first.
 *
 * `shown` is the requester address and key fingerprint the user saw on the
 * row, sent with every Approve: Rust seals only if the row it re-reads still
 * carries exactly those, so a key swapped in after display is refused.
 * `approveAnyway` is the explicit step for a row whose `sealState` needs it.
 */
export async function approveEmailInvite(
  label: string,
  inviteId: string,
  target: DriveTarget | undefined,
  shown: ShownRequesterKey,
): Promise<{ status: "sealed" | "already_sealed" }> {
  return invoke<{ status: "sealed" | "already_sealed" }>("approve_email_invite", {
    label,
    inviteId,
    shownRequester: shown.requesterSs58,
    shownFingerprint: shown.fingerprint,
    approveAnyway: shown.approveAnyway,
    ...targetArgs(target),
  });
}

/** What the user saw on a row when they chose Approve (K-1). */
export interface ShownRequesterKey {
  requesterSs58: string;
  fingerprint: string;
  /** The "Approve anyway" step was confirmed. */
  approveAnyway: boolean;
}

/** This account's own invite key, for Settings. */
export interface OwnInviteKey {
  /** The full account address. */
  account: string;
  /** Fingerprint of the published invite key; absent while locked. */
  fingerprint?: string;
}

/**
 * This account's address and invite-key fingerprint: what someone approving
 * an invitation to this account sees, to check with them.
 */
export async function ownInviteKey(): Promise<OwnInviteKey> {
  return invoke<OwnInviteKey>("own_invite_key_identity");
}

/**
 * Sent by Rust, over the channel {@link startInviteAutoSeal} hands it, each
 * time it delivers an emailed invitation's key on its own
 * (`shared_drives::auto_seal`), so the owner never had to press Approve.
 */
export interface InviteKeyDelivered {
  /** The drive's label, which is its name. */
  label: string;
  folderHash: string;
  inviteId: string;
  /** Absent when the address is hidden (a placeholder address). */
  recipientEmail?: string;
  /** Present for a folder invitation. */
  pathPrefix?: string;
}

/**
 * Start delivering emailed invitation keys in the background while this
 * account is signed in. Rust decides everything else (owner only, never
 * prompts, plan gate, cadence); `folderInvites` is whether folder
 * collaboration is on, the flag that shows a folder invitation's Approve.
 */
export async function startInviteAutoSeal(
  folderInvites: boolean,
  onDelivered: (delivered: InviteKeyDelivered) => void,
): Promise<void> {
  // A channel, not an app event: an event also reaches every other window
  // that listens for it, and a delivery names the recipient's address.
  const channel = new Channel<InviteKeyDelivered>();
  channel.onmessage = onDelivered;
  await invoke("start_invite_auto_seal", { folderInvites, onDelivered: channel });
}

/** Stop the background delivery. Sign-out stops it in Rust as well. */
export async function stopInviteAutoSeal(): Promise<void> {
  await invoke("stop_invite_auto_seal");
}

/** Ask the background delivery to look again now. */
export async function nudgeInviteAutoSeal(): Promise<void> {
  await invoke("nudge_invite_auto_seal");
}

/** Rust's as-you-type verdict on an invite address. */
export interface InviteEmailCheck {
  /** Whether "Send invite" may be pressed. */
  valid: boolean;
  /** What to say under the field; absent while it is empty or valid. */
  message?: string;
}

/**
 * Check a typed invite address with the same rule the send applies
 * (`validate_invite_email` in Rust). No network call, so the dialog can ask
 * on every change.
 */
export async function checkInviteEmail(email: string): Promise<InviteEmailCheck> {
  return invoke<InviteEmailCheck>("check_invite_email", { email });
}

/** The server has no mail service: say email invites are coming soon. */
export function isEmailInvitesUnavailable(error: unknown): boolean {
  return isNotReady(error, "EMAIL_INVITES_UNAVAILABLE");
}

/** Folder invites are off on this server: sharing one folder is coming soon. */
export function isFolderInvitesUnavailable(error: unknown): boolean {
  return isNotReady(error, "FOLDER_INVITES_UNAVAILABLE");
}

/** Editor folder invites are off: Editor on one folder is coming soon. */
export function isFolderEditorInvitesUnavailable(error: unknown): boolean {
  return isNotReady(error, "FOLDER_EDITOR_INVITES_UNAVAILABLE");
}

/** A folder invite cannot be mailed yet: email for one folder is coming soon. */
export function isFolderEmailInvitesUnavailable(error: unknown): boolean {
  return isNotReady(error, "FOLDER_EMAIL_INVITES_UNAVAILABLE");
}

/**
 * The drive already holds as many people as its owner's plan allows, so Rust
 * refused an invite that would bring someone new, before anything was sent.
 */
export function isDriveFull(error: unknown): boolean {
  return isNotReady(error, "DRIVE_FULL");
}

/** One folder shared WITH this account (a folder grant it holds). */
export interface MyFolderGrantInfo {
  ownerSs58: string;
  ownerName?: string;
  folderHash: string;
  /** The drive the folder belongs to, as its owner named it. */
  displayLabel: string;
  /** The granted folder, drive-relative. */
  pathPrefix: string;
  /** `reader` (Viewer) or `writer` (Editor); anything else reads as Viewer. */
  role: string;
  createdAt: string;
  /**
   * Whether this account may change files in the folder, decided in Rust:
   * an Editor grant, writer grants on at the server, and not frozen.
   */
  canWrite: boolean;
  /**
   * People holding a grant on exactly this folder, this account included.
   * Omit / undefined means unknown — never draw "0 members" from absence.
   */
  memberCount?: number;
  frozen?: boolean;
  frozenUntil?: string;
}

/**
 * The folders shared WITH this account, apart from whole-drive memberships so
 * a grant is never mistaken for the drive. Empty on a server without folder
 * grants.
 */
export async function listMyFolderGrants(): Promise<MyFolderGrantInfo[]> {
  return invoke<MyFolderGrantInfo[]>("list_my_folder_grants");
}

/** What one folder shared with this account holds, over its whole subtree. */
export interface FolderGrantStats {
  fileCount: number;
  totalBytes: number;
  /** The folder was too wide to read in full: both figures are lower bounds. */
  truncated: boolean;
}

/**
 * The size of ONE folder shared on its own, never its drive's: Rust browses
 * the folder itself (`folder_grant_stats`), which a holder may do.
 */
export async function folderGrantStats(
  ownerSs58: string,
  folderHash: string,
  pathPrefix: string,
): Promise<FolderGrantStats> {
  return invoke<FolderGrantStats>("folder_grant_stats", {
    ownerSs58,
    folderHash,
    pathPrefix,
  });
}
