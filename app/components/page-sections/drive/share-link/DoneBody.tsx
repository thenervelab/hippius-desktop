"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, ExternalLink } from "lucide-react";

import { Button, Icons } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import { useStepBack } from "@/components/page-sections/shares/rules/stepBack";
import { LinkRules } from "@/components/page-sections/shares/rules/LinkRules";
import RecipientLinks from "@/components/page-sections/shares/insights/RecipientLinks";
import type { ShareLink } from "@/app/lib/tauri/shares";
import LinkEngagementSwitches from "../LinkEngagementSwitches";
import { FirstViewEmailSwitch, SecureLinkSection } from "../SecureLinkSection";
import ChatPreviewSwitch from "./ChatPreviewSwitch";
import {
  BACK,
  COPY_LINK,
  COPY_PASSWORD,
  DONE,
  KEEP_LINK,
  LINK_COPIED,
  MORE_SETTINGS,
  OPEN_IN_BROWSER,
  PASSWORD,
  REVOKE,
  REVOKE_CONFIRM,
  REVOKE_QUESTION,
  REVOKE_WARNING,
  SEND_PASSWORD_SEPARATELY,
  SHARE_LINK,
} from "./copy";
import DialogFooter from "./DialogFooter";
import { FinishedLinkExpiryRow } from "./ExpiryRow";
import LinkField, { CopyButton } from "./LinkField";
import { withoutPasswordComments, type Engagement, type ExpiryEdit } from "./shareFlow";
import { useFinishedLink } from "./useFinishedLink";

/** How long the finished view ignores clicks after it appears. */
const SETTLE_MS = 400;

/** A read-only value in a `LinkField`: an input, so a click selects it all. */
const FIELD_VALUE = "min-w-0 flex-1 truncate bg-transparent text-body-03 text-drive-text outline-none";

/**
 * The link just made: the link to copy or open, its password (shown here and
 * never again), its expiry and switches, and Revoke beside Done. Its rules,
 * links per person and emails are one step in, under More settings, so the
 * dialog stays short.
 */
export default function DoneBody({
  link,
  fileName,
  password,
  chatPreview,
  engagement,
  expiry,
  autoCopied,
  onCopy,
  onOpen,
  onClose,
  onUpgrade,
  onRevoke,
}: {
  link: ShareLink;
  /** The shared file's or folder's name: the Watermark card reads it. */
  fileName: string;
  password?: string;
  /** How long the link was made to last, and how to change it. */
  expiry: ExpiryEdit;
  /** A chat preview was asked for with this link: offer to turn it off. */
  chatPreview: boolean;
  /** The link's switches, when the dialog showed them: they can be changed here. */
  engagement: Engagement | null;
  /** The link was put on the clipboard when it was made. */
  autoCopied: boolean;
  onCopy: () => Promise<boolean>;
  onOpen: () => void | Promise<void>;
  onClose: () => void;
  onUpgrade: () => void;
  onRevoke: () => void | Promise<void>;
}) {
  const {
    copied,
    copyLink,
    copiedPassword,
    copyPassword,
    previewOn,
    previewSaving,
    changePreview,
    switches,
    switchesSaving,
    switchesNote,
    changeSwitches,
    download,
    downloadRefused,
    changeDownload,
    watermark,
    watermarkRefused,
    changeWatermark,
    ttl,
    expiresAt,
    expirySaving,
    changeExpiry,
    changeExpiryDate,
  } = useFinishedLink({ link, password, chatPreview, engagement, expiry, autoCopied, onCopy });
  // A rule's editor is open in place of the rest of the dialog.
  const [rulePushed, setRulePushed] = useState(false);
  // More settings is open in place of the link and its switches. Folder
  // links have none here.
  const [moreOpen, setMoreOpen] = useState(false);
  const hasMore = engagement !== null;
  const moreRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const openMore = (open: boolean) => {
    setMoreOpen(open);
    // After the row or the arrow that takes the focus is drawn.
    requestAnimationFrame(() => (open ? backRef : moreRef).current?.focus({ preventScroll: true }));
  };
  const main = !moreOpen && !rulePushed;
  // Revoke asks first, as Shared links does.
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);
  // Escape leaves More settings, and takes back the question about revoking.
  useStepBack(moreOpen && !rulePushed, (closing) => {
    if (closing) return false;
    openMore(false);
    return true;
  });
  useStepBack(confirmingRevoke && !revoking, (closing) => {
    if (closing) return false;
    setConfirmingRevoke(false);
    return true;
  });
  // A second click on Create lands here as the dialog changes; for a moment
  // the finished view takes no clicks, so it opens nothing by accident.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);

  const revoke = async () => {
    setRevoking(true);
    try {
      await onRevoke();
    } finally {
      setRevoking(false);
      setConfirmingRevoke(false);
    }
  };

  return (
    <div className={settled ? "contents" : "pointer-events-none contents"}>
      <p role="status" className="sr-only">
        {copied ? LINK_COPIED : null}
      </p>
      {main && (
        <LinkField
          actions={
            <>
              <IconButton label={OPEN_IN_BROWSER} showTitle size="xs" onClick={() => void onOpen()}>
                <ExternalLink />
              </IconButton>
              <CopyButton label={COPY_LINK} copied={copied} onCopy={() => void copyLink()} />
            </>
          }
        >
          <input
            readOnly
            aria-label={SHARE_LINK}
            value={link.shareUrl}
            onFocus={(e) => e.currentTarget.select()}
            className={FIELD_VALUE}
          />
        </LinkField>
      )}

      {moreOpen && !rulePushed && (
        <div className="flex items-center gap-1">
          <IconButton ref={backRef} label={BACK} size="xs" className="-ml-1.5" onClick={() => openMore(false)}>
            <ArrowLeft />
          </IconButton>
          <h3 className="text-body-03 text-drive-text">{MORE_SETTINGS}</h3>
        </div>
      )}

      <SecureLinkSection>
        {main && (
          <>
            {password && (
              <div className="flex flex-col gap-1.5 pb-2">
                <p className="text-body-03 text-drive-text-menu">{PASSWORD}</p>
                <LinkField
                  actions={
                    <CopyButton
                      label={COPY_PASSWORD}
                      copied={copiedPassword}
                      onCopy={() => void copyPassword()}
                    />
                  }
                >
                  <input
                    readOnly
                    aria-label={PASSWORD}
                    value={password}
                    onFocus={(e) => e.currentTarget.select()}
                    className={`${FIELD_VALUE} font-mono`}
                  />
                </LinkField>
                <p className="text-body-04 text-drive-text-muted">{SEND_PASSWORD_SEPARATELY}</p>
              </div>
            )}

            <FinishedLinkExpiryRow
              ttl={ttl}
              expiresAt={expiresAt}
              saving={expirySaving}
              onChange={expiry.by ? (next) => void changeExpiry(next) : undefined}
              onDate={expiry.by === "file" ? (day) => void changeExpiryDate(day) : undefined}
            />

            {engagement && switches && (
              <>
                <LinkEngagementSwitches
                  offered={withoutPasswordComments(engagement.offered, Boolean(password))}
                  value={switches}
                  disabled={switchesSaving}
                  switchesInPlan={engagement.switchesInPlan}
                  onChange={(next) => void changeSwitches(next)}
                  onUpgrade={onUpgrade}
                />
                {switchesNote && (
                  <p role="status" className="pt-1 text-body-04 text-drive-danger">
                    {switchesNote}
                  </p>
                )}
              </>
            )}

            {chatPreview && !password && (
              <ChatPreviewSwitch
                checked={previewOn}
                disabled={previewSaving}
                onChange={(next) => void changePreview(next)}
              />
            )}

            {hasMore && (
              <button
                ref={moreRef}
                type="button"
                onClick={() => openMore(true)}
                className="-mx-1.5 flex min-h-[34px] items-center justify-between gap-3 rounded-md px-1.5 text-left text-body-03 text-drive-text-menu outline-none transition-colors hover:bg-drive-row-active focus-visible:ring-2 focus-visible:ring-drive-accent/40"
              >
                {MORE_SETTINGS}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-drive-icon" />
              </button>
            )}
          </>
        )}

        {/* Kept while hidden, so what was typed is there on the way back. */}
        <div hidden={main}>
          {/* The link's other rules as cards; a card's editor opens in place of
              the dialog's other rows, with a back arrow. Gate and NDA are file
              links only (Rust leaves the NDA out on a password link). The
              expiry has its own row above, so it gets no card here. */}
          <LinkRules
            shareToken={engagement ? link.shareToken : null}
            fileName={fileName}
            download={engagement ? download : null}
            onDownloadChange={(next) => void changeDownload(next)}
            downloadRefused={downloadRefused}
            watermark={engagement ? watermark : null}
            onWatermarkChange={(next) => void changeWatermark(next)}
            watermarkRefused={watermarkRefused}
            savingSwitches={switchesSaving}
            switchesInPlan={engagement?.switchesInPlan ?? null}
            expiresAt={undefined}
            passwordOn={engagement ? Boolean(password) : null}
            onUpgrade={onUpgrade}
            onPushedChange={setRulePushed}
          />

          {!rulePushed && (
            <>
              {/* File links only; Rust offers it only on a server with links per person. */}
              {engagement && <RecipientLinks shareToken={link.shareToken} onUpgrade={onUpgrade} />}
              {/* The link's own email setting is for file links only, like links per person. */}
              <FirstViewEmailSwitch
                viewsCounted={Boolean(switches?.insights)}
                shareToken={engagement ? link.shareToken : undefined}
              />
            </>
          )}
        </div>
      </SecureLinkSection>

      {main && confirmingRevoke && (
        <DialogFooter>
          <div role="alertdialog" aria-label={REVOKE_QUESTION} className="mr-auto flex min-w-0 flex-col">
            <p className="text-body-03 font-medium text-drive-text">{REVOKE_QUESTION}</p>
            <p className="text-body-04 text-drive-text-muted">{REVOKE_WARNING}</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            autoFocus
            disabled={revoking}
            onClick={() => setConfirmingRevoke(false)}
          >
            {KEEP_LINK}
          </Button>
          <Button
            type="button"
            variant="destructiveSolid"
            size="xs"
            loading={revoking}
            disabled={revoking}
            onClick={() => void revoke()}
          >
            {REVOKE_CONFIRM}
          </Button>
        </DialogFooter>
      )}

      {!rulePushed && !(main && confirmingRevoke) && (
        <DialogFooter>
          {main && (
            <Button
              type="button"
              variant="destructiveSoft"
              size="xs"
              className="mr-auto"
              onClick={() => setConfirmingRevoke(true)}
            >
              <Icons.Trash className="size-3.5" aria-hidden />
              {REVOKE}
            </Button>
          )}
          <Button type="button" variant="primary" size="xs" className="min-w-[89px]" onClick={onClose}>
            {DONE}
          </Button>
        </DialogFooter>
      )}
    </div>
  );
}
