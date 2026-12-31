"use client";

import React from "react";
import { WifiOff, ServerCrash, ShieldAlert, Clock, type LucideIcon } from "lucide-react";
import Banner, { type BannerTone } from "@/components/ui/Banner";
import { cn } from "@/lib/utils";
import { useAtomValue } from "jotai";
import {
  syncEngineHealthAtom,
  type ConnectivityStatusType,
} from "@/app/lib/store/syncAtoms";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import useIsOnline from "@/lib/hooks/useIsOnline";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { Button } from "@/components/ui/button";

interface SyncConnectivityAlertProps {
  className?: string;
  variant?: "banner" | "compact";
}

const STATUS_CONFIG: Record<
  Exclude<ConnectivityStatusType, "connected">,
  { tone: BannerTone; icon: LucideIcon; title: string; description: string }
> = {
  // Shown only while the computer itself reports a connection (the page's
  // own offline banner covers a computer with none), so it must not say
  // "you are offline".
  network_offline: {
    tone: "warning",
    icon: WifiOff,
    title: "No connection to Hippius",
    description:
      "Files sync again once it is back. Your files on this computer are safe.",
  },
  server_unreachable: {
    tone: "warning",
    icon: ServerCrash,
    title: "Can\u2019t reach Hippius",
    description:
      "Your files are safe on this computer and sync again when Hippius is back.",
  },
  auth_expired: {
    tone: "danger",
    icon: ShieldAlert,
    title: "Session expired",
    description: "Sign in again to keep syncing.",
  },
  degraded: {
    tone: "warning",
    icon: Clock,
    title: "Hippius is slow to respond",
    description: "Syncing may take longer than usual.",
  },
};

/**
 * Whether the engine's state is worth a banner of its own here.
 *
 * Not when the engine says offline and so does the computer: the page's
 * `OfflineBanner` (mounted above every page) already says it, and two
 * banners for one dropped connection, worded differently, read as two
 * problems. An engine offline while the computer reports a connection
 * still shows, since nothing else would say it.
 */
export function showsSyncConnectivityAlert(
  status: ConnectivityStatusType,
  isSyncConfigured: boolean,
  computerOnline: boolean,
): boolean {
  if (status === "connected" || !isSyncConfigured) return false;
  return !(status === "network_offline" && !computerOnline);
}

/**
 * Alert banner shown when the sync engine detects connectivity issues.
 * Auto-dismisses when connectivity is restored.
 *
 * Only shows if sync has been configured and status is not "connected".
 */
export const SyncConnectivityAlert: React.FC<SyncConnectivityAlertProps> = ({
  className,
  variant = "banner",
}) => {
  const health = useAtomValue(syncEngineHealthAtom);
  const isSyncConfigured = useAtomValue(hasConfiguredDrivesAtom);
  const computerOnline = useIsOnline();

  if (health.status === "connected") return null;
  if (!showsSyncConnectivityAlert(health.status, isSyncConfigured, computerOnline)) return null;

  const { tone, icon, title, description } = STATUS_CONFIG[health.status];
  return (
    <Banner
      tone={tone}
      icon={icon}
      title={title}
      className={cn("mb-3.5", className)}
      actions={health.status === "auth_expired" ? <SignInAgainButton /> : undefined}
    >
      {variant === "banner" ? description : null}
    </Banner>
  );
};

/**
 * An expired session only mends with a new sign-in, so the banner offers it
 * rather than asking the user to find Sign out and sign back in: the same
 * step the expired-session toast's "Sign in again" takes.
 */
function SignInAgainButton() {
  const { logout } = useWalletAuth();
  return (
    <Button variant="primary" size="xs" onClick={() => void logout("/login")}>
      Sign in again
    </Button>
  );
}
