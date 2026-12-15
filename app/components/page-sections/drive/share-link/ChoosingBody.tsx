"use client";

import { Button } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Select } from "@/components/ui/select/Select";
import { cn } from "@/lib/utils";
import { TTL_OPTIONS } from "@/components/page-sections/shares/rules/LinkRules";
import type { ShareChoice, ShareTtl, ShareVisibility } from "@/app/lib/tauri/shares";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import LinkEngagementSwitches from "../LinkEngagementSwitches";
import { FirstViewEmailSwitch, SecureLinkSection } from "../SecureLinkSection";
import ChatPreviewSwitch from "./ChatPreviewSwitch";
import {
  ACCESS_PRIVATE,
  ACCESS_PUBLIC,
  CANCEL,
  CREATE_LINK,
  FOLDER_COPY_NOTICE,
  FOLDER_LIVE_NOTICE,
  LINK_EXPIRES,
  MEASURING,
  PASSWORD,
  PASSWORD_NO_COMMENTS,
  passwordTooShortNote,
  PRIVATE_ACCESS_NOTE,
  publicAccessNote,
  RECENTLY_MODIFIED,
  REFUSAL_WAY_BACK,
  SHARE_ACCESS,
} from "./copy";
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

/**
 * The pre-mint picker, shared by the in-app and Finder entry points. The user
 * chooses how long the link lives and whether it needs a password; the parent
 * then runs the mint. Reuses the shared `SegmentedControl` and `Button` so it
 * reads as first-class app UI (matches the done/error bodies).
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

  return (
    <div className="font-geist">
      <div className="mb-6 flex flex-col gap-1.5">
        <SecureLinkSection>
          <SegmentedControl<ShareVisibility>
            ariaLabel={SHARE_ACCESS}
            fullWidth
            showActiveIndicator={false}
            value={visibility}
            onChange={onVisibilityChange}
            options={[
              { label: ACCESS_PUBLIC, value: "public" },
              { label: ACCESS_PRIVATE, value: "private" },
            ]}
          />
          <p className="text-xs text-grey-50 dark:text-grey-dark-600">
            {visibility === "public"
              ? publicAccessNote(folderKind)
              : PRIVATE_ACCESS_NOTE}
          </p>

          {visibility === "private" && (
            <div className="mt-2 flex flex-col gap-1">
              <label
                htmlFor="share-password"
                className="text-xs font-medium text-grey-30 dark:text-grey-dark-700"
              >
                {PASSWORD}
              </label>
              <Input
                id="share-password"
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                spellCheck={false}
                autoComplete="off"
                className="font-mono text-sm"
              />
              {passwordTooShort && (
                <p className="text-xs text-red-500">
                  {passwordTooShortNote(PASSWORD_MIN_LEN)}
                </p>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-col gap-1">
            {/* The Radix trigger is named via `ariaLabel` (no labelable element
                to point `htmlFor` at), so this is a purely visual caption. */}
            <span className="text-xs font-medium text-grey-30 dark:text-grey-dark-700">
              {LINK_EXPIRES}
            </span>
            <Select
              ariaLabel={LINK_EXPIRES}
              value={ttl}
              onValueChange={(value) => setTtl(value as ShareTtl)}
              options={TTL_OPTIONS.map(({ label, value }) => ({ label, value }))}
            />
          </div>

          {/* No first-view email without counted views: shown only while
              Insights is on for this link. */}
          <FirstViewEmailSwitch viewsCounted={Boolean(switchesOffered?.insights) && engagement.insights} />
        </SecureLinkSection>

        {/* A hairline keeps the switches below out of the section above. */}
        {(previewShown || switchesOffered) && (
          <div aria-hidden className="mt-4 h-px bg-grey-80 dark:bg-[#333]" />
        )}

        {previewShown && (
          <ChatPreviewSwitch checked={chatPreview} onChange={setChatPreview} />
        )}

        {switchesOffered && (
          <>
            <LinkEngagementSwitches
              offered={withoutPasswordComments(switchesOffered, visibility === "private")}
              value={engagement}
              switchesInPlan={switchesInPlan}
              onChange={setEngagement}
              onUpgrade={onUpgrade}
            />
            {visibility === "private" && switchesOffered.comments && (
              <p className="mt-1.5 text-xs text-grey-50 dark:text-grey-dark-600">{PASSWORD_NO_COMMENTS}</p>
            )}
          </>
        )}

        <p
          className="mt-3 break-all text-sm text-grey-20 dark:text-grey-dark-800"
          title={filename}
        >
          {filename}
          {sizeBytes !== null && (
            <span className="ml-2 whitespace-nowrap text-grey-40 dark:text-grey-dark-600">
              {formatBytes(sizeBytes)}
            </span>
          )}
          {sizeBytes === null && sizePending && (
            <span className="ml-2 whitespace-nowrap text-grey-40 dark:text-grey-dark-600">
              {MEASURING}
            </span>
          )}
        </p>

        {refusal !== null && (
          <>
            <p role="alert" className="mt-2 text-xs text-red-500">
              {refusal}
            </p>
            {/* Confirm stays disabled, and this chooser never re-measures:
                the way back is a fresh click once the folder is fixed. */}
            <p className="mt-1 text-xs text-grey-40 dark:text-grey-dark-600">
              {REFUSAL_WAY_BACK}
            </p>
          </>
        )}

        {modifiedSecsAgo !== null &&
          modifiedSecsAgo < RECENTLY_MODIFIED_SECS && (
            <p className="mt-1 text-xs text-grey-40 dark:text-grey-dark-600">
              {RECENTLY_MODIFIED}
            </p>
          )}

        {folderKind === "live" && <FolderNotice>{FOLDER_LIVE_NOTICE}</FolderNotice>}
        {folderKind === "copy" && <FolderNotice>{FOLDER_COPY_NOTICE}</FolderNotice>}
      </div>

      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="primary"
          size="auto"
          disabled={passwordTooShort || refusal !== null}
          onClick={confirm}
          className={cn(
            "h-[52px] w-full rounded-[6px] border text-base font-normal tracking-[-0.36px]",
            "border-[#3167DD] bg-[#3167DD] text-white",
            "hover:bg-[#2454c4] hover:border-[#2454c4]",
            "dark:hover:bg-[#2a5ad0] dark:hover:border-[#2a5ad0]",
          )}
        >
          {CREATE_LINK}
        </Button>
        <Button
          type="button"
          variant="defaultStable"
          size="auto"
          onClick={onCancel}
          className="h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
        >
          {CANCEL}
        </Button>
      </div>
    </div>
  );
}

function FolderNotice({ children }: { children: string }) {
  return (
    <p className="mt-3 text-xs text-grey-50 dark:text-grey-dark-600">
      {children}
    </p>
  );
}
