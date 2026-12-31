"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";

import { cn } from "@/app/lib/utils";
import { useDriveServiceStatus } from "@/app/lib/hooks/useDriveServiceStatus";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useDriveSubscription } from "@/app/lib/hooks/api/useDriveSubscription";
import Banner from "@/components/ui/Banner";
import { Button } from "@/components/ui/button";

import {
  getDriveStatusBanner,
  type DriveStatusBanner as DriveStatusBannerContent,
} from "./driveStatusBannerState";
import { readOnlyDate } from "./readOnlyDate";

/**
 * A `Banner` from a resolver: tone, copy, optional action, optional
 * dismissal. Purely presentational and content-agnostic, so any page can
 * draw the same frame from its own resolver — the Overview page uses it
 * for the no-plan state without inheriting the Drive page's billing
 * states.
 *
 * Renders nothing when there is nothing to say, so it can be mounted
 * unconditionally.
 *
 * `className` carries the caller's own spacing: this component ships
 * none, because the Drive page and the Overview page sit in wrappers
 * with different horizontal padding and a baked-in `mx-3` double-indents
 * one of them.
 *
 * `actionAsButton` (default true) puts Upgrade / See storage plans / Top
 * up on the right as a primary button — what Overview wants. Drive
 * already shows Upgrade in the plan chip header, so it passes false and
 * gets an underlined text link under the description instead.
 */
export const StatusBanner: React.FC<{
  banner: DriveStatusBannerContent | null;
  className?: string;
  actionAsButton?: boolean;
}> = ({ banner, className, actionAsButton = true }) => {
  const dismissKey = banner?.dismissKey;

  // Read once on mount rather than during render: localStorage is
  // unavailable in some contexts and throws, and a banner is not worth
  // failing a page for.
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!dismissKey) return;
    try {
      setDismissed(window.localStorage.getItem(dismissKey) === "1");
    } catch {
      setDismissed(false);
    }
  }, [dismissKey]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    if (!dismissKey) return;
    try {
      window.localStorage.setItem(dismissKey, "1");
    } catch {
      // A dismissal that cannot be remembered is still worth honouring
      // for this session.
    }
  }, [dismissKey]);

  if (!banner || dismissed) return null;

  return (
    <Banner
      role="status"
      tone={banner.tone}
      // A plan still being set up resolves on its own, so it shows progress.
      busy={banner.tone === "info"}
      title={banner.title}
      className={className}
      actions={
        actionAsButton && banner.action ? (
          <Button asLink href={banner.action.href} variant="primary" size="xs">
            {banner.action.label}
          </Button>
        ) : null
      }
      onDismiss={banner.dismissKey ? dismiss : undefined}
      dismissLabel={`Dismiss ${banner.title}`}
    >
      {banner.description}
      {!actionAsButton && banner.action ? (
        <>
          {" "}
          {/* A text link, not a button: Drive already has Upgrade in the
              plan chip, and a filled button would compete with it. */}
          <Link href={banner.action.href} className="whitespace-nowrap font-medium underline underline-offset-2">
            {banner.action.label}
          </Link>
        </>
      ) : null}
    </Banner>
  );
};

/**
 * What Drive wants the user to know about their plan, on the Drive page.
 *
 * Scoped to this page on purpose, the way the console scopes it: a Drive
 * problem belongs where the user can act on it and where the rest of the
 * screen gives it context.
 */
const DriveStatusBanner: React.FC<{ className?: string }> = ({ className }) => {
  const { data } = useDriveServiceStatus();
  // The capacity decision comes from Rust; an account with none of it
  // gets the loudest banner here, ahead of any billing state.
  const { data: overview } = useStorageOverview();
  // When the plan ended, the banners name the day the drive becomes read-only.
  const { data: subscription } = useDriveSubscription();

  return (
    <StatusBanner
      banner={getDriveStatusBanner(
        data,
        overview?.source,
        overview?.overDisplay,
        readOnlyDate(subscription, overview?.source),
      )}
      actionAsButton={false}
      className={cn("mx-3 mb-3.5", className)}
    />
  );
};

export default DriveStatusBanner;
