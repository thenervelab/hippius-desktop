"use client";

// The Shared Drives page's empty and error states, centred in the
// list's own card:
//
// - nothing shared either way: what a shared drive is for, the way to share
//   one (or, on a plan without sharing, the plan that includes it), and the
//   docs;
// - one tab empty: what would go there and, where it is this account's move,
//   the way to start;
// - a list that could not load: what happened and Try again, never an empty
//   state, because the page does not know.
//
// The words are in `sharedDrivesCopy.ts`.

import React from "react";
import { ArrowUpRight, CloudOff, Plus, RotateCw, Sparkles, Users } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { Button } from "@/components/ui/button";

import {
  SHARED_DRIVES_DOCS_URL,
  SHARE_A_DRIVE_LABEL,
  TRY_AGAIN_LABEL,
  UPGRADE_PLAN_LABEL,
  sharedDrivesEmptyCopy,
  sharedDrivesErrorCopy,
} from "./sharedDrivesCopy";
import type { SharedDrivesFilter } from "./sharedDrivesState";
import PanelState from "@/components/ui/PanelState";

export {
  SHARED_DRIVES_DOCS_URL,
  SHARE_A_DRIVE_EMPTY_LINE,
  SHARE_A_DRIVE_EMPTY_TITLE,
  SHARE_A_DRIVE_LABEL,
} from "./sharedDrivesCopy";

function DocsLink() {
  return (
    <a
      href={SHARED_DRIVES_DOCS_URL}
      // Docs open in the browser, never in the app's own webview.
      onClick={(e) => {
        e.preventDefault();
        void openUrl(SHARED_DRIVES_DOCS_URL).catch((err) =>
          console.error("Failed to open the shared drives docs:", err),
        );
      }}
      className="rounded text-drive-accent-link hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
    >
      How shared drives work
      {/* Inline, so on a narrow window the arrow wraps with the last
          word instead of standing apart from it. */}
      <ArrowUpRight className="ml-1 inline size-3.5 align-[-2px]" aria-hidden />
    </a>
  );
}

export interface ShareADriveEmptyStateProps {
  /** Which list is empty: everything, or one tab. */
  scope?: SharedDrivesFilter;
  /**
   * Whether this account's plan shares drives. False words the card for
   * Free and Starter: the plan that includes sharing, and Upgrade plan in
   * place of Share a drive.
   */
  canShare?: boolean;
  onShareDrive: () => void;
  onUpgrade?: () => void;
}

export default function ShareADriveEmptyState({
  scope = "all",
  canShare = true,
  onShareDrive,
  onUpgrade,
}: ShareADriveEmptyStateProps) {
  const copy = sharedDrivesEmptyCopy(scope, canShare);
  const titleId = `shared-drives-empty-${scope}-title`;
  const action =
    copy.action === "share"
      ? { text: SHARE_A_DRIVE_LABEL, icon: <Plus className="size-4" aria-hidden />, onClick: onShareDrive }
      : copy.action === "upgrade" && onUpgrade
        ? { text: UPGRADE_PLAN_LABEL, icon: <Sparkles className="size-4" aria-hidden />, onClick: onUpgrade }
        : null;

  return (
    <section aria-labelledby={titleId} data-testid={`shared-drives-empty-${scope}`}>
      <PanelState
        icon={<Users />}
        titleId={titleId}
        title={copy.title}
        description={copy.description}
        footer={<DocsLink />}
      >
        {action ? (
          <Button type="button" variant="primary" size="compact" onClick={action.onClick}>
            {action.icon}
            {action.text}
          </Button>
        ) : null}
      </PanelState>
    </section>
  );
}

/**
 * The list could not be loaded. Says what happened in plain words and
 * offers Try again; the page also retries by itself when the connection
 * comes back.
 */
export function SharedDrivesLoadError({
  scope = "all",
  offline,
  onRetry,
}: {
  scope?: SharedDrivesFilter;
  offline: boolean;
  onRetry: () => void;
}) {
  const copy = sharedDrivesErrorCopy(scope, offline);
  const titleId = `shared-drives-error-${scope}-title`;
  return (
    <section aria-labelledby={titleId} role="alert" data-testid="shared-drives-error">
      <PanelState
        icon={<CloudOff />}
        tone="danger"
        titleId={titleId}
        title={copy.title}
        description={copy.description}
      >
        <Button type="button" variant="secondary" size="compact" onClick={onRetry}>
          <RotateCw className="size-4" aria-hidden />
          {TRY_AGAIN_LABEL}
        </Button>
      </PanelState>
    </section>
  );
}
