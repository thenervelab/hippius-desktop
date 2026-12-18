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

interface SyncConnectivityAlertProps {
  className?: string;
  variant?: "banner" | "compact";
}

const STATUS_CONFIG: Record<
  Exclude<ConnectivityStatusType, "connected">,
  { tone: BannerTone; icon: LucideIcon; title: string; description: string }
> = {
  network_offline: {
    tone: "warning",
    icon: WifiOff,
    title: "You appear to be offline",
    description:
      "Files won\u2019t sync until your connection is restored. Your local files are safe.",
  },
  server_unreachable: {
    tone: "warning",
    icon: ServerCrash,
    title: "Sync server unreachable",
    description:
      "Your files are safe on this computer and will sync when the server is back.",
  },
  auth_expired: {
    tone: "danger",
    icon: ShieldAlert,
    title: "Session expired",
    description: "Sign in again to go on syncing.",
  },
  degraded: {
    tone: "warning",
    icon: Clock,
    title: "Sync server responding slowly",
    description: "Syncing may take longer than usual.",
  },
};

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

  if (health.status === "connected" || !isSyncConfigured) return null;

  const { tone, icon, title, description } = STATUS_CONFIG[health.status];
  return (
    <Banner tone={tone} icon={icon} title={title} className={cn("mb-3.5", className)}>
      {variant === "banner" ? description : null}
    </Banner>
  );
};
