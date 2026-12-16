"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui";
import { CopyButton } from "./LinkField";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { Input } from "@/components/ui/input";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import type { ShareChoice } from "@/app/lib/tauri/shares";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import LinkEngagementSwitches from "../LinkEngagementSwitches";
import { FirstViewEmailSwitch, SecureLinkSection } from "../SecureLinkSection";
import ChatPreviewSwitch from "./ChatPreviewSwitch";
import {
  CANCEL,
  COPY_PASSWORD,
  copyPasswordFailed,
  CREATE_LINK,
  FOLDER_COPY_NOTICE,
  FOLDER_LIVE_NOTICE,
  MEASURING,
  PASSWORD,
  PASSWORD_NO_COMMENTS,
  PASSWORD_NOTE,
  passwordTooShortNote,
  RECENTLY_MODIFIED,
  REFUSAL_WAY_BACK,
  REQUIRE_PASSWORD,
} from "./copy";
import DialogFooter from "./DialogFooter";
import { NewLinkExpiryRow } from "./ExpiryRow";
import ItemLine from "./ItemLine";
import SettingRow from "./SettingRow";
import { withoutPasswordComments, type FolderKind, type PreviewSubject, type SwitchSource } from "./shareFlow";
import { PASSWORD_MIN_LEN, useShareChoice } from "./useShareChoice";

/**
 * How recently a file must have been touched for the chooser to caution that
 * it may still be arriving.
 *
 * Deliberately a hint, not a gate. "Modified seconds ago" is exactly as true
 * of a file the user just saved on purpose as of one mid-download, so this
 * only ever adds a line of text — the size above it is the signal that
 * actually distinguishes the two. A minute is long enough to cover a stalled
 * write and short enough not to nag the ordinary save-then-share flow.
 */
const RECENTLY_MODIFIED_SECS = 60;

const NOTE = "text-body-04 text-drive-text-muted";

/**
 * The pre-mint picker, shared by the in-app and Finder entry points. The user
 * chooses how long the link lives, whether it needs a password and which of
 * its switches start on; the parent then runs the mint.
 */
export default function ChoosingBody({
  filename,
  previewSubject,
  folderKind,
  sizeBytes,
  sizePending,
  refusal,
  modifiedSecsAgo,
  onConfirm,
  onCancel,
  onUpgrade,
}: {
  filename: string;
  previewSubject: PreviewSubject;
  /** The folder share's kind, or `null` for a file. */
  folderKind: FolderKind | null;
  /** Source size, when known. `null` renders nothing rather than "0 B". */
  sizeBytes: number | null;
  /** The size is still being measured (a Finder folder copy). */
  sizePending: boolean;
  /**
   * Rust's sentence for why this share would be refused, shown verbatim;
   * the confirm stays disabled, since it would fail with the same words.
   */
  refusal: string | null;
  /** Seconds since last modification, when known. */
  modifiedSecsAgo: number | null;
  onConfirm: (choice: ShareChoice, offered: SwitchSource | null) => void;
  onCancel: () => void;
  onUpgrade: () => void;
}) {
  const {
    visibility,
    onVisibilityChange,
    password,
    setPassword,
    passwordTooShort,
    ttl,
    setTtl,
    previewShown,
    chatPreview,
    setChatPreview,
    switchesOffered,
    switchesInPlan,
    engagement,
    setEngagement,
    confirm,
  } = useShareChoice({ previewSubject, onConfirm });

  const isPrivate = visibility === "private";

  // The password can be copied from its field, as on the finished link.
  const [copiedPassword, setCopiedPassword] = useState(false);
  const resetCopied = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (resetCopied.current) clearTimeout(resetCopied.current);
    },
    [],
  );
  const copyPassword = async () => {
    if (!password || copiedPassword) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopiedPassword(true);
      resetCopied.current = setTimeout(() => setCopiedPassword(false), 2000);
    } catch (err) {
      toast.error(copyPasswordFailed(errorMessage(err)));
    }
  };

  return (
    <>
      <div className="flex flex-col gap-1">
        <ItemLine
          name={filename}
          detail={sizeBytes !== null ? formatBytes(sizeBytes) : sizePending ? MEASURING : null}
        />
        {refusal !== null && (
          <>
            <p role="alert" className="text-body-04 text-drive-danger">
              {refusal}
            </p>
            {/* Confirm stays disabled, and this chooser never re-measures:
                the way back is a fresh click once the folder is fixed. */}
            <p className={NOTE}>{REFUSAL_WAY_BACK}</p>
          </>
        )}
        {modifiedSecsAgo !== null && modifiedSecsAgo < RECENTLY_MODIFIED_SECS && (
          <p className={NOTE}>{RECENTLY_MODIFIED}</p>
        )}
      </div>

      <SecureLinkSection>
        <NewLinkExpiryRow value={ttl} onChange={setTtl} />

        <SettingRow label={REQUIRE_PASSWORD}>
          <ToggleSwitch
            ariaLabel={REQUIRE_PASSWORD}
            checked={isPrivate}
            onChange={(on) => onVisibilityChange(on ? "private" : "public")}
          />
        </SettingRow>
        {isPrivate && (
          <div className="flex flex-col gap-1 pb-2">
            {/* Not masked on purpose: the sender reads it off the screen and
                passes it on. */}
            <Input
              id="share-password"
              aria-label={PASSWORD}
              type="text"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              fieldSize="compact"
              className="font-mono"
              endAdornment={
                password ? (
                  <CopyButton label={COPY_PASSWORD} copied={copiedPassword} onCopy={() => void copyPassword()} />
                ) : undefined
              }
              error={passwordTooShort ? passwordTooShortNote(PASSWORD_MIN_LEN) : undefined}
            />
            {!passwordTooShort && <p className={NOTE}>{PASSWORD_NOTE}</p>}
          </div>
        )}

        {switchesOffered && (
          <>
            <LinkEngagementSwitches
              offered={withoutPasswordComments(switchesOffered, isPrivate)}
              value={engagement}
              switchesInPlan={switchesInPlan}
              onChange={setEngagement}
              onUpgrade={onUpgrade}
            />
            {isPrivate && switchesOffered.comments && (
              <p className={`${NOTE} pt-1`}>{PASSWORD_NO_COMMENTS}</p>
            )}
          </>
        )}

        {/* No first-view email without counted views: shown only while
            Insights is on for this link. */}
        <FirstViewEmailSwitch viewsCounted={Boolean(switchesOffered?.insights) && engagement.insights} />

        {previewShown && <ChatPreviewSwitch checked={chatPreview} onChange={setChatPreview} />}
      </SecureLinkSection>

      {folderKind === "live" && <p className={NOTE}>{FOLDER_LIVE_NOTICE}</p>}
      {folderKind === "copy" && <p className={NOTE}>{FOLDER_COPY_NOTICE}</p>}

      <DialogFooter>
        <Button type="button" variant="secondary" size="xs" onClick={onCancel}>
          {CANCEL}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="xs"
          disabled={passwordTooShort || refusal !== null}
          onClick={confirm}
        >
          {CREATE_LINK}
        </Button>
      </DialogFooter>
    </>
  );
}
