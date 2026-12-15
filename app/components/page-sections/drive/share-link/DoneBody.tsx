"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";

import { Button, Icons } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import { LinkRules } from "@/components/page-sections/shares/rules/LinkRules";
import RecipientLinks from "@/components/page-sections/shares/insights/RecipientLinks";
import type { ShareLink } from "@/app/lib/tauri/shares";
import LinkEngagementSwitches from "../LinkEngagementSwitches";
import { FirstViewEmailSwitch, SecureLinkSection } from "../SecureLinkSection";
import ChatPreviewSwitch from "./ChatPreviewSwitch";
import {
  COPY_LINK,
  COPY_PASSWORD,
  DONE,
  OPEN_IN_BROWSER,
  PASSWORD,
  REVOKE,
  SEND_PASSWORD_SEPARATELY,
  SHARE_LINK,
} from "./copy";
import DialogFooter from "./DialogFooter";
import { FinishedLinkExpiryRow } from "./ExpiryRow";
import LinkField, { CopyButton } from "./LinkField";
import { withoutPasswordComments, type Engagement, type ExpiryEdit } from "./shareFlow";
import { useFinishedLink } from "./useFinishedLink";

/** A read-only value in a `LinkField`: an input, so a click selects it all. */
const FIELD_VALUE = "min-w-0 flex-1 truncate bg-transparent text-body-03 text-drive-text outline-none";

/**
 * The link just made: the link to copy or open, its password (shown here and
 * never again), its expiry and switches, its rules and links per person, and
 * Revoke beside Done.
 */
export default function DoneBody({
  link,
  fileName,
  password,
  chatPreview,
  engagement,
  expiry,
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
  onCopy: () => void | Promise<void>;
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
  } = useFinishedLink({ link, password, chatPreview, engagement, expiry, onCopy });
  // A rule's editor is open in place of the rest of the dialog.
  const [rulePushed, setRulePushed] = useState(false);

  return (
    <>
      {!rulePushed && (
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

      <SecureLinkSection>
        {!rulePushed && (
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
          </>
        )}

        {/* The link's other rules as cards; a card's editor opens in place of
            the dialog's other rows, with a back arrow. Gate and NDA are file
            links only (Rust leaves the NDA out on a password link). The
            expiry has its own row above, so it gets no card here. */}
        <LinkRules
          className={rulePushed ? undefined : "mt-2"}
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
      </SecureLinkSection>

      {!rulePushed && (
        <DialogFooter>
          <Button
            type="button"
            variant="destructiveSoft"
            size="xs"
            className="mr-auto"
            onClick={() => void onRevoke()}
          >
            <Icons.Trash className="size-3.5" aria-hidden />
            {REVOKE}
          </Button>
          <Button type="button" variant="primary" size="xs" className="min-w-[89px]" onClick={onClose}>
            {DONE}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}
