"use client";

import React from "react";
import { Check, Copy as CopyIcon } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import { errorMessage } from "@/app/lib/utils/errorUtils";
import { cn } from "@/lib/utils";

export default function LinkCell({ shareUrl }: { shareUrl: string | null }) {
  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    if (!shareUrl || copied) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Link copied to clipboard");
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy link");
    }
  };

  if (!shareUrl) {
    return (
      <span className="text-xs italic text-grey-50 dark:text-grey-dark-600">
        Not available on this device
      </span>
    );
  }

  return (
    <div className="flex items-center gap-1.5 min-w-0 max-w-[320px]">
      {/* The webview must not navigate itself to the share page; hand the
          link to the system browser, like every other external link here. */}
      <button
        type="button"
        onClick={() => {
          openUrl(shareUrl).catch((err) =>
            toast.error(`Could not open link: ${errorMessage(err)}`),
          );
        }}
        className="min-w-0 text-left text-xs text-primary-50 font-mono truncate hover:underline underline-offset-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50"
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
          "shrink-0 p-1 rounded transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50",
          copied
            ? "text-success-50"
            : "text-grey-40 hover:text-grey-10 hover:bg-grey-90 dark:text-grey-dark-600 dark:hover:text-white dark:hover:bg-black-400",
        )}
      >
        {copied ? <Check className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </button>
    </div>
  );
}
