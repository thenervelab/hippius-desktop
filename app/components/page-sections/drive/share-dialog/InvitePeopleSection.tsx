"use client";

// The Share dialog's "By email" tab: one address, one role, one button. It
// only ever calls the email command (`POST /v1/drive-invites/email`), which binds the invite to
// the recipient, so nothing here can mint a link anybody else could use.
//
// The address is checked by Rust as it is typed (`check_invite_email`, the
// same rule the send applies), so the field says what is wrong before Send
// is pressed and can never accept what the send would refuse.

import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import Input from "@/components/ui/input";
import { Select } from "@/components/ui/select/Select";
import {
  checkInviteEmail,
  emailDriveInvite,
  emailInvitesAvailable,
  isSessionLocked,
  type DriveTarget,
  type InviteEmailCheck,
} from "@/app/lib/tauri/sharedDrives";
import {
  driveRoleDescription,
  driveRoleLabel,
  type DriveRole,
} from "@/app/lib/shared-drives/roles";
import { MANAGER_EMAIL_INVITES_ENABLED } from "@/app/lib/featureFlags";
import { UserPlus } from "lucide-react";
import { COMING_SOON_COPY, emailInviteRolesFor } from "../shareDriveModalState";
import { InlineNotice } from "./InlineNotice";
import { SectionNoticeView } from "./SectionNoticeView";
import { emailInviteNote, isOnDrive, noticeForError, type SectionNotice } from "./shareDialogState";
import { useUnlockThenResume } from "./useUnlockThenResume";

/** Under the email field, on drives and folders alike. */
export const EMAIL_INVITE_HINT = "They get their own invite, just for them.";
/**
 * Added for a drive while an address is being typed and Manager is not
 * offered by email (`MANAGER_EMAIL_INVITES_ENABLED` off).
 */
export const EMAIL_MANAGER_HINT =
  "To add a Manager, invite them as an Editor, then change their role once they join.";

const NOT_CHECKED: InviteEmailCheck = { valid: false };

/**
 * The info toast after a send whose key could not be sealed to the recipient
 * at once: the invite went out, and an owner or Manager delivers the key once
 * they open it (automatically while the app is open, or with Approve).
 */
export const MAY_NEED_APPROVING = "They may need approving when they open it.";

const NO_EMAILS: readonly string[] = [];

export function InvitePeopleSection({
  label,
  pathPrefix,
  target,
  onSent,
  onUpgrade,
  onNotEntitled,
  onDriveFull,
  full = false,
  emailsWithAccess = NO_EMAILS,
}: {
  label: string;
  /** Present for a folder; the folder rides on the email request. */
  pathPrefix: string | null;
  target?: DriveTarget;
  onSent: () => void;
  onUpgrade: () => void;
  /**
   * The server refused because the plan does not include sharing: the
   * dialog swaps every add-people control for its upgrade card.
   */
  onNotEntitled?: () => void;
  /** Rust refused because the drive is full: the dialog reads room again. */
  onDriveFull?: () => void;
  /** The drive is full (Rust's `capacity.full`): only someone already on it can be sent to. */
  full?: boolean;
  /** Addresses already on the drive, from Rust. */
  emailsWithAccess?: readonly string[];
}) {
  const folder = pathPrefix !== null;
  // A drive keeps the Editor default every earlier build sent; a folder
  // starts at Viewer, since Editor on one folder may still be coming soon.
  const [role, setRole] = useState<DriveRole>(folder ? "reader" : "writer");
  const [email, setEmail] = useState("");
  const [check, setCheck] = useState<InviteEmailCheck>(NOT_CHECKED);
  // Say what is wrong with the address only once somebody has left the field
  // or pressed Send: a half-typed address is not a mistake yet.
  const [showCheck, setShowCheck] = useState(false);
  const [sending, setSending] = useState(false);
  // The in-flight guard is a ref, not `sending`: the send resumed after an
  // unlock runs through `sendRef`, which can still hold the copy of `send`
  // from the render where `sending` was true, and would refuse itself.
  const inFlight = useRef(false);
  const [notice, setNotice] = useState<SectionNotice | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  // The mail probe, as a hint only: the section is always offered, and a
  // known "no mail here" just says so before anyone types an address.
  const [mailKnownOff, setMailKnownOff] = useState(false);
  const checkSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    emailInvitesAvailable(label, target)
      .then((available) => {
        if (!cancelled) setMailKnownOff(!available);
      })
      .catch(() => {
        // Unknown stays unknown: sending is still the real answer.
      });
    return () => {
      cancelled = true;
    };
  }, [label, target]);

  const handleEmailChange = useCallback((next: string) => {
    setEmail(next);
    setSentTo(null);
    setNotice((n) => (n?.kind === "error" ? null : n));
    const seq = ++checkSeq.current;
    checkInviteEmail(next)
      .then((result) => {
        // Only the answer for what is in the field now.
        if (seq === checkSeq.current) setCheck(result);
      })
      .catch(() => {
        if (seq === checkSeq.current) setCheck(NOT_CHECKED);
      });
  }, []);

  const unlockThenResume = useUnlockThenResume();
  const sendRef = useRef<(asRole: DriveRole, afterUnlock?: boolean) => Promise<void>>(async () => {});

  const send = useCallback(
    async (asRole: DriveRole, afterUnlock = false) => {
      setShowCheck(true);
      if (inFlight.current) return;
      // Enter can beat the as-you-type answer; ask once more before refusing.
      let verdict = check;
      if (!verdict.valid) {
        verdict = await checkInviteEmail(email).catch(() => NOT_CHECKED);
        setCheck(verdict);
        if (!verdict.valid) return;
      }
      const address = email.trim();
      // Enter on a full drive: nothing for someone new (Send is disabled too).
      if (full && !isOnDrive(emailsWithAccess, address)) return;
      inFlight.current = true;
      setSending(true);
      setNotice(null);
      setSentTo(null);
      try {
        const sent = await emailDriveInvite(label, address, {
          role: asRole,
          target,
          ...(folder ? { pathPrefix: pathPrefix ?? "" } : {}),
        });
        // Ready for the next person: the dialog stays open.
        checkSeq.current++;
        setEmail("");
        setCheck(NOT_CHECKED);
        setShowCheck(false);
        setSentTo(address);
        if (sent.presealed === false) toast.info(MAY_NEED_APPROVING);
        onSent();
      } catch (err) {
        // Locked: nothing was sent. Unlock, then send the same address once
        // more; a cancelled unlock is refused again the same way, and the
        // address stays in the field either way.
        if (isSessionLocked(err)) {
          if (!afterUnlock) unlockThenResume(() => void sendRef.current(asRole, true));
          return;
        }
        const next = noticeForError(err);
        if (next.kind === "notEntitled") onNotEntitled?.();
        if (next.kind === "driveFull") onDriveFull?.();
        if (next.kind === "comingSoon" && next.text === COMING_SOON_COPY.email) {
          setMailKnownOff(true);
        }
        setNotice(next);
      } finally {
        inFlight.current = false;
        setSending(false);
      }
    },
    [check, email, label, target, folder, pathPrefix, onSent, onNotEntitled, onDriveFull, unlockThenResume, full, emailsWithAccess],
  );
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const sendAsViewer = useCallback(() => {
    setRole("reader");
    void send("reader");
  }, [send]);

  const mailOff = mailKnownOff && notice === null;
  // Composing once the field holds anything; clearing it folds the row away.
  const composing = email.trim().length > 0;
  // A full drive has no place for someone new: Send and the role wait for
  // an address already on it, which takes none.
  const noPlace = full && !isOnDrive(emailsWithAccess, email);
  const blocked = sending || !check.valid || mailKnownOff || noPlace;
  const invalidMessage = showCheck && !check.valid ? check.message : undefined;
  const roleNote = emailInviteNote({ folder, role });

  return (
    <div className="@container">
      <form
        className="flex flex-col gap-2 @xs:flex-row @xs:items-start"
        onSubmit={(e) => {
          e.preventDefault();
          void send(role);
        }}
        noValidate
      >
        <div className="min-w-0 flex-1">
          <Input
            aria-label="Email address"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="Add people by email"
            value={email}
            onChange={(e) => handleEmailChange(e.target.value)}
            onBlur={() => {
              if (email.trim()) setShowCheck(true);
            }}
            aria-invalid={invalidMessage ? true : undefined}
            aria-describedby={invalidMessage ? "share-invite-email-error" : undefined}
            startAdornment={<UserPlus className="size-4" aria-hidden />}
            wrapperClassName="min-h-[34px] items-center gap-2 px-3 py-1.5 shadow-none sm:min-h-[34px] sm:items-center dark:shadow-none"
            className="text-[13px] leading-5 tracking-normal sm:tracking-normal"
          />
        </div>
        {/* The role and the button appear only once there is an address to
            send to: at rest the tab is one field, like any share sheet. */}
        {composing ? (
          <div className="flex gap-2">
            <Select
              ariaLabel="Invite role"
              value={role}
              onValueChange={(value) => {
                setRole(value as DriveRole);
                setNotice((n) => (n?.kind === "folderEditor" ? null : n));
              }}
              options={emailInviteRolesFor(folder, MANAGER_EMAIL_INVITES_ENABLED).map((r) => ({
                label: driveRoleLabel(r),
                value: r,
                description: driveRoleDescription(r),
              }))}
              size="compact"
              minimal
              disabled={noPlace}
              className="w-[96px] shrink-0"
            />
            <Button
              type="submit"
              variant="primary"
              size="auto"
              disabled={blocked}
              className="h-[34px] flex-1 whitespace-nowrap rounded-[8px] px-3.5 text-[13px] font-medium @xs:flex-none"
            >
              {sending ? "Sending…" : "Send invite"}
            </Button>
          </div>
        ) : null}
      </form>

      {invalidMessage ? (
        <p id="share-invite-email-error" className="mt-1.5 text-xs text-error-70">
          {invalidMessage}
        </p>
      ) : null}

      {/* What an emailed invite is, at rest too; with Manager picked, that
          it works once and has to be taken up within 24 hours. While Manager
          is not offered by email, how to add one on a drive instead. */}
      <div className="mt-2 flex flex-col gap-1 empty:hidden">
        {full ? null : <p className="text-xs text-grey-50 dark:text-grey-dark-600">{EMAIL_INVITE_HINT}</p>}
        {composing && roleNote ? (
          <p className="text-xs text-grey-50 dark:text-grey-dark-600">{roleNote}</p>
        ) : null}
        {composing && !folder && !MANAGER_EMAIL_INVITES_ENABLED ? (
          <p className="text-xs text-grey-50 dark:text-grey-dark-600">{EMAIL_MANAGER_HINT}</p>
        ) : null}
      </div>

      {sentTo ? (
        <InlineNotice tone="success" className="mt-3">
          Invite sent to {sentTo}
        </InlineNotice>
      ) : null}
      {mailOff ? (
        <InlineNotice tone="info" className="mt-3">
          {COMING_SOON_COPY.email}
        </InlineNotice>
      ) : null}
      {notice ? (
        <SectionNoticeView
          notice={notice}
          viewOnlyLabel="Send as view only"
          onViewOnly={sendAsViewer}
          onUpgrade={onUpgrade}
          className="mt-3"
        />
      ) : null}
    </div>
  );
}
