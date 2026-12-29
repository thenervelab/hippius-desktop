"use client";

import React from "react";
import { Check, Copy as CopyIcon } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import { errorMessage } from "@/app/lib/utils/errorUtils";
import { LINK_COPIED, linkCopiedToast } from "@/components/page-sections/shares/insights/panelLinkMedia";
import { cn } from "@/lib/utils";

export default function LinkCell({ shareUrl }: { shareUrl: string | null }) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    if (!shareUrl || copied) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success(LINK_COPIED, linkCopiedToast(shareUrl));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy link");
    }
  };

  if (!shareUrl) {
    return (
      <span className="block truncate text-drive-text-muted">
        Not available on this device
      </span>
    );
  }

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {/* The webview must not navigate itself to the share page; hand the
          link to the system browser, like every other external link here. */}
      <button
        type="button"
        onClick={() => {
          openUrl(shareUrl).catch((err) =>
            toast.error(`Could not open link: ${errorMessage(err)}`),
          );
        }}
        className="min-w-0 flex-1 truncate rounded text-left text-cell font-medium text-drive-accent-link underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
        title={shareUrl}
      >
        {shareUrl}
      </button>
      <button
        type="button"
        onClick={handleCopy}
        title={copied ? "Copied!" : "Copy link"}
        aria-label="Copy link"
        className={cn(
          "shrink-0 rounded p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
          copied ? "text-drive-success" : "text-drive-icon hover:bg-drive-row-active hover:text-drive-text",
        )}
      >
        {copied ? <Check className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </button>
    </div>
  );
}
