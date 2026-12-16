"use client";

import React, { useCallback, useMemo } from "react";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { openUrl } from "@tauri-apps/plugin-opener";

import IconButton from "@/components/ui/IconButton";
import { Discord, RefreshCcwDot, X } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

import { useReferralLinks } from "@/lib/hooks/api/useReferralLinks";
import { REFERRAL_CODE_CONFIG } from "@/lib/config";

/* Compact referral-link block used as the rightSlot of the page header: the
 * link to copy, the share buttons and a refresh. */

const TelegramIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.479.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z" />
  </svg>
);

interface ReferralLinkHeaderProps {
  referralUrl?: string | null;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

const ReferralLinkHeader: React.FC<ReferralLinkHeaderProps> = ({
  referralUrl: referralUrlProp,
  onRefresh,
  isRefreshing = false,
}) => {
  const { links, reload } = useReferralLinks();

  const mostRecentLink = useMemo(() => {
    if (!links || links.length === 0) return null;
    return links[links.length - 1];
  }, [links]);

  const referralUrl =
    referralUrlProp ??
    (mostRecentLink
      ? `${REFERRAL_CODE_CONFIG.link}${mostRecentLink.code}`
      : null);

  const displayUrl = referralUrl ?? "No referral link yet";

  const handleCopy = useCallback(() => {
    if (!referralUrl) return;
    navigator.clipboard.writeText(referralUrl);
    toast.success("Referral link copied to clipboard!");
  }, [referralUrl]);

  // External URLs must be opened via Tauri's opener plugin —
  // `window.open()` is a no-op in a Tauri webview because the runtime
  // intercepts navigation requests it can't route. Other pages
  // (CreditsWidget, etc.) use the same plugin via `openLinkByKey`.
  const handleShareX = useCallback(async () => {
    if (!referralUrl) return;
    const text = encodeURIComponent(
      `🚀 I'm using @Hippius_cloud for distributed storage, compute & more!\n\nJoin using my referral link and we both earn credits:\n${referralUrl}\n\n#Hippius #Web3 #Distributed`,
    );
    try {
      await openUrl(`https://x.com/intent/tweet?text=${text}`);
    } catch {
      toast.error("Failed to open X. Please try again.");
    }
  }, [referralUrl]);

  const handleShareTelegram = useCallback(async () => {
    if (!referralUrl) return;
    const url = encodeURIComponent(referralUrl);
    const text = encodeURIComponent(
      "🚀 I'm using Hippius for distributed storage, compute & more! Join using my referral link and we both earn credits:",
    );
    try {
      await openUrl(`https://t.me/share/url?url=${url}&text=${text}`);
    } catch {
      toast.error("Failed to open Telegram. Please try again.");
    }
  }, [referralUrl]);

  const handleShareDiscord = useCallback(async () => {
    if (!referralUrl) return;
    const shareText = `🚀 Check out Hippius: distributed storage, compute & more!\n\nJoin using my referral link and we both earn credits:\n${referralUrl}`;
    try {
      await navigator.clipboard.writeText(shareText);
      toast.success(
        "Referral message copied! Paste it in any Discord channel.",
      );
    } catch {
      toast.error("Failed to copy to clipboard.");
    }
  }, [referralUrl]);

  const handleRefresh = useCallback(() => {
    if (onRefresh) {
      onRefresh();
    } else if (reload) {
      reload();
    }
    toast.success("Refreshing referral data…");
  }, [onRefresh, reload]);

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={handleCopy}
        disabled={!referralUrl}
        aria-label="Copy referral link"
        className="flex h-9 w-[227px] shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-drive-border bg-drive-surface px-3 shadow-inset-bevel transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="min-w-0 flex-1 truncate text-left font-mono text-body-04 text-drive-text">
          {displayUrl}
        </span>
        <Copy className="size-4 shrink-0 text-drive-text-muted" />
      </button>

      <IconButton
        label="Share on X"
        variant="secondary"
        size="regular"
        onClick={handleShareX}
        disabled={!referralUrl}
      >
        <X />
      </IconButton>
      <IconButton
        label="Share on Telegram"
        variant="secondary"
        size="regular"
        onClick={handleShareTelegram}
        disabled={!referralUrl}
      >
        <TelegramIcon className="size-[18px]" />
      </IconButton>
      <IconButton
        label="Share on Discord"
        variant="secondary"
        size="regular"
        onClick={handleShareDiscord}
        disabled={!referralUrl}
      >
        <Discord />
      </IconButton>
      <IconButton
        label="Refresh"
        variant="secondary"
        size="regular"
        onClick={handleRefresh}
        disabled={isRefreshing}
      >
        <RefreshCcwDot className={cn(isRefreshing && "animate-spin")} />
      </IconButton>
    </div>
  );
};

export default ReferralLinkHeader;
