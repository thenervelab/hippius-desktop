"use client";

// The Share link dialog, opened on a file or folder that already has a
// live link: it leads with that link (copy it, see when it was made and when
// it ends, manage it) so the user always knows it exists, and keeps making a
// second link possible but secondary. The dialog's create form is unchanged
// and is what "Create a new link" opens.

import { useState } from "react";
import { BarChart3, Eye, EyeOff, Lock } from "lucide-react";

import { Button, Icons } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";
import {
  COPY_LINK,
  HIDDEN_DOTS,
  HIDE_LINK,
  LINK_LOCKED_NOTE,
  SHOW_LINK,
  maskedLink,
} from "@/components/page-sections/shares/insights/panelLinkMedia";
import { copyLinkLabel, linkFacts, LINK_ELSEWHERE_MESSAGE, type ExistingLink } from "./existingLink";
import DialogFooter from "./share-link/DialogFooter";
import ItemLine from "./share-link/ItemLine";
import LinkField, { CopyButton } from "./share-link/LinkField";

/** The heading over an existing link. */
export function existingLinkHeading(kind: ExistingLink["kind"]): string {
  return kind === "folder" ? "This folder already has a link" : "This file already has a link";
}

/** The sentence under the heading. */
export function existingLinkLead(link: ExistingLink): string {
  const what = link.kind === "folder" ? "folder" : "file";
  // Locked or made elsewhere, the note under the link says what to do.
  if (link.state !== "ready") return "The link still works.";
  if (link.isPrivate === true) return `People need the link and its password to open this ${what}.`;
  return `Anyone with the link can open this ${what}.`;
}

export const CREATE_ANOTHER_LABEL = "Create a new link";
export const CREATE_ANOTHER_NOTE = "This makes a separate link. The one above keeps working.";
export const MANAGE_IN_SHARED_LINKS = "Manage in Shared Links";

const NOTE = "text-body-04 text-drive-text-muted";
const TEXT_BUTTON =
  "inline-flex items-center gap-1.5 rounded text-body-04 text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none";

export function ExistingLinkBody({
  link,
  filename,
  onCopy,
  onManage,
  onInsights,
  onCreateAnother,
}: {
  link: ExistingLink;
  filename: string;
  /** Copy the link, or unlock and then copy it. `true` once it is copied. */
  onCopy: () => Promise<boolean>;
  /** Open Shared Links at this item's links. */
  onManage: () => void;
  /** Open the link's Insights, when it has them. */
  onInsights?: () => void;
  /** Show the create form for a second link. The dialog's own close button closes it. */
  onCreateAnother: () => void;
}) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const ready = link.state === "ready" && Boolean(link.url);
  const facts = linkFacts(link);

  const copy = async () => {
    if (!(await onCopy())) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    // `contents`: the rows and the sticky footer stay the dialog body's own.
    <div className="contents" data-testid="existing-link">
      <ItemLine name={filename} />
      <div className="flex flex-col gap-0.5">
        <p className="text-body-03 text-drive-text">{existingLinkHeading(link.kind)}</p>
        <p className={NOTE}>{existingLinkLead(link)}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <LinkField
          testId="existing-link-field"
          leading={ready ? null : <Lock aria-hidden className="size-4 shrink-0 text-drive-text-subtle" />}
          actions={
            ready ? (
              <>
                <IconButton
                  label={shown ? HIDE_LINK : SHOW_LINK}
                  showTitle
                  size="xs"
                  onClick={() => setShown((v) => !v)}
                >
                  {shown ? <EyeOff /> : <Eye />}
                </IconButton>
                <CopyButton label={COPY_LINK} copied={copied} onCopy={() => void copy()} />
              </>
            ) : null
          }
        >
          <span className="sr-only">{ready ? "Link: " : "Link hidden"}</span>
          <span
            aria-hidden={!ready || undefined}
            className={cn(
              "min-w-0 flex-1 select-text text-body-03",
              ready ? "text-drive-text" : "text-drive-text-subtle",
              shown ? "break-all" : "truncate",
            )}
            data-testid="existing-link-text"
          >
            {ready ? (shown ? link.url : maskedLink(link.url)) : HIDDEN_DOTS}
          </span>
        </LinkField>

        {link.state === "locked" && <p className={NOTE}>{LINK_LOCKED_NOTE}</p>}
        {link.state === "elsewhere" && <p className={NOTE}>{LINK_ELSEWHERE_MESSAGE}</p>}

        {facts.length > 0 && (
          <ul
            className={cn("flex flex-wrap gap-x-3 gap-y-1", NOTE)}
            aria-label="About this link"
            data-testid="existing-link-facts"
          >
            {facts.map((fact, i) => (
              <li key={fact} className="flex items-center gap-3">
                {i > 0 && <span aria-hidden className="size-[3px] rounded-full bg-current opacity-60" />}
                {fact}
              </li>
            ))}
          </ul>
        )}
        {link.count > 1 && (
          <p className={NOTE}>{`This ${link.kind} has ${link.count} links. This is the newest one.`}</p>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
          <button type="button" onClick={onManage} className={TEXT_BUTTON}>
            <Icons.Link className="size-3.5" aria-hidden />
            {MANAGE_IN_SHARED_LINKS}
          </button>
          {onInsights && (
            <button type="button" onClick={onInsights} className={TEXT_BUTTON}>
              <BarChart3 className="size-3.5" aria-hidden />
              View insights
            </button>
          )}
        </div>
      </div>

      {/* Secondary on purpose: the link above is usually what is wanted,
          and a second one is a separate link to keep track of. */}
      <p className="text-body-04 text-drive-text-subtle">{CREATE_ANOTHER_NOTE}</p>
      <DialogFooter>
        <Button type="button" variant="secondary" size="xs" onClick={onCreateAnother}>
          {CREATE_ANOTHER_LABEL}
        </Button>
        {link.state !== "elsewhere" && (
          <Button type="button" variant="primary" size="xs" onClick={() => void copy()}>
            {copied ? "Copied" : copyLinkLabel(link)}
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

/**
 * Held while the listing that says whether the item has a link is read, so
 * the dialog never shows the create form and then swaps it for the link.
 */
export function ExistingLinkSkeleton() {
  const block = "animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none";
  return (
    <div className="flex flex-col" data-testid="existing-link-loading" aria-busy="true" aria-label="Checking for a link">
      <div className={cn(block, "h-4 w-2/3")} />
      <div className={cn(block, "mt-2 h-3 w-5/6")} />
      <div className={cn(block, "mt-4 h-[42px] rounded-panel")} />
      <div className={cn(block, "mt-4 h-9")} />
    </div>
  );
}
