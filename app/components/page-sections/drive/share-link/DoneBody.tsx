"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";

import { Button, Icons } from "@/components/ui";
import { cn } from "@/lib/utils";
import { LinkRules } from "@/components/page-sections/shares/rules/LinkRules";
import RecipientLinks from "@/components/page-sections/shares/insights/RecipientLinks";
import type { ShareLink } from "@/app/lib/tauri/shares";
import LinkEngagementSwitches from "../LinkEngagementSwitches";
import { FirstViewEmailSwitch, SecureLinkSection } from "../SecureLinkSection";
import ChatPreviewSwitch from "./ChatPreviewSwitch";
import {
  COPIED,
  COPY_LINK,
  COPY_PASSWORD,
  DONE,
  OPEN_IN_BROWSER,
  PASSWORD,
  REVOKE,
  SEND_PASSWORD_SEPARATELY,
} from "./copy";
import { withoutPasswordComments, type Engagement, type ExpiryEdit } from "./shareFlow";
import { useFinishedLink } from "./useFinishedLink";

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
  const urlRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = urlRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [link.shareUrl]);

  // The URL is rendered inside a textarea (not a div) so that:
  //   (1) `findByDisplayValue` keeps working in the test suite, and
  //   (2) users can select-all + Cmd-C on a long URL on browsers
  //       where the inline copy button isn't reachable.
  return (
    <div className="font-geist">
      {!rulePushed && (
        <>
      <div
        className={cn(
          "mb-6 flex items-start gap-2 rounded-[8px] border p-3",
          "border-grey-80 bg-white",
          "dark:border-[#494949] dark:bg-[#1f1f1f]",
        )}
      >
        <textarea
          ref={urlRef}
          readOnly
          value={link.shareUrl}
          onFocus={(e) => e.currentTarget.select()}
          rows={1}
          className={cn(
            "flex-1 resize-none overflow-hidden break-all bg-transparent font-mono text-xs outline-none",
            "text-grey-10 dark:text-grey-dark-800",
          )}
        />
        <button
          type="button"
          onClick={copyLink}
          title={copied ? COPIED : COPY_LINK}
          aria-label={COPY_LINK}
          className={cn(
            "shrink-0 rounded-md border px-1.5 py-1 transition-colors",
            copied
              ? "border-success-90 bg-success-100 text-success-50 dark:border-success-50/60 dark:bg-success-50/10 dark:text-success-50"
              : cn(
                  "border-grey-80 bg-grey-90 text-grey-10 hover:bg-grey-80",
                  "dark:border-[#494949] dark:bg-[#2c2c2c] dark:text-white dark:hover:bg-[#363636]",
                ),
          )}
        >
          {copied ? (
            <Check className="size-4" />
          ) : (
            <Icons.Copy className="size-4" />
          )}
        </button>
      </div>

      {chatPreview && !password && (
        <div className="-mt-3 mb-6">
          <ChatPreviewSwitch
            checked={previewOn}
            disabled={previewSaving}
            onChange={(next) => void changePreview(next)}
          />
        </div>
      )}

      {engagement && switches && (
        <div className="-mt-3 mb-6">
          <LinkEngagementSwitches
            offered={withoutPasswordComments(engagement.offered, Boolean(password))}
            value={switches}
            disabled={switchesSaving}
            switchesInPlan={engagement.switchesInPlan}
            onChange={(next) => void changeSwitches(next)}
            onUpgrade={onUpgrade}
          />
          {switchesNote && (
            <p role="status" className="mt-2 text-xs leading-[1.45] text-error-50 dark:text-error-70">
              {switchesNote}
            </p>
          )}
        </div>
      )}

        </>
      )}

      <SecureLinkSection className="mb-6">
        {/* The link's rules as cards; a card's editor opens in place of the
            dialog's other rows, with a back arrow. Gate and NDA are file
            links only (Rust leaves the NDA out on a password link). */}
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
          expiresAt={expiresAt}
          expiry={
            expiry.by
              ? {
                  ttl,
                  saving: expirySaving,
                  onChange: (next) => void changeExpiry(next),
                  onDate: expiry.by === "file" ? (day) => void changeExpiryDate(day) : undefined,
                }
              : null
          }
          passwordOn={Boolean(password)}
          onUpgrade={onUpgrade}
          onPushedChange={setRulePushed}
        />
        {!rulePushed && (
          <>
        {password && (
          <div className="mt-3">
            <p className="mb-1.5 text-xs font-medium text-grey-30 dark:text-grey-dark-700">
              {PASSWORD}
            </p>
            <div
              className={cn(
                "flex items-center gap-2 rounded-[8px] border p-3",
                "border-grey-80 bg-white",
                "dark:border-[#494949] dark:bg-[#1f1f1f]",
              )}
            >
              <input
                readOnly
                value={password}
                onFocus={(e) => e.currentTarget.select()}
                className={cn(
                  "flex-1 bg-transparent font-mono text-xs outline-none",
                  "text-grey-10 dark:text-grey-dark-800",
                )}
              />
              <button
                type="button"
                onClick={copyPassword}
                title={copiedPassword ? COPIED : COPY_PASSWORD}
                aria-label={COPY_PASSWORD}
                className={cn(
                  "shrink-0 rounded-md border px-1.5 py-1 transition-colors",
                  copiedPassword
                    ? "border-success-90 bg-success-100 text-success-50 dark:border-success-50/60 dark:bg-success-50/10 dark:text-success-50"
                    : cn(
                        "border-grey-80 bg-grey-90 text-grey-10 hover:bg-grey-80",
                        "dark:border-[#494949] dark:bg-[#2c2c2c] dark:text-white dark:hover:bg-[#363636]",
                      ),
                )}
              >
                {copiedPassword ? (
                  <Check className="size-4" />
                ) : (
                  <Icons.Copy className="size-4" />
                )}
              </button>
            </div>
            <p className="mt-1.5 text-xs text-grey-50 dark:text-grey-dark-600">
              {SEND_PASSWORD_SEPARATELY}
            </p>
          </div>
        )}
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

      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="primary"
          size="auto"
          onClick={onOpen}
          className={cn(
            "h-[52px] w-full rounded-[6px] border text-base font-normal tracking-[-0.36px]",
            "border-[#3167DD] bg-[#3167DD] text-white",
            "hover:bg-[#2454c4] hover:border-[#2454c4]",
            "dark:hover:bg-[#2a5ad0] dark:hover:border-[#2a5ad0]",
          )}
        >
          {OPEN_IN_BROWSER}
        </Button>
        <Button
          type="button"
          variant="defaultStable"
          size="auto"
          onClick={onClose}
          className="h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
        >
          {DONE}
        </Button>
        <button
          type="button"
          onClick={onRevoke}
          className={cn(
            "mx-auto mt-1 flex items-center gap-1.5 text-xs font-medium transition-colors",
            "text-error-70 hover:text-error-60",
          )}
        >
          <Icons.Trash className="size-3.5" />
          {REVOKE}
        </button>
      </div>
      )}
    </div>
  );
}
