"use client";

import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowUpRight, BookOpen, MessageCircle } from "lucide-react";

export const SUPPORT_DOCS_URL = "https://docs.hippius.com/use/help-support";

/** Where Hippius users talk to each other. */
export const COMMUNITY_URL = "https://discord.hippius.com";

function HelpLinkCard({
  href,
  icon,
  title,
  description,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      onClick={() => void openUrl(href)}
      className="group flex min-w-0 items-start gap-3 rounded-panel border border-drive-border bg-drive-surface p-4 text-left shadow-bevel transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
    >
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-drive-accent/10 text-drive-accent [&>svg]:size-[18px]"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex items-center gap-1 text-body-02 text-drive-text">
          {title}
          <ArrowUpRight
            aria-hidden
            className="size-3.5 text-drive-text-muted transition-transform group-hover:-translate-y-px group-hover:translate-x-px"
          />
        </span>
        <span className="text-body-03 text-drive-text-muted">
          {description}
        </span>
      </span>
    </button>
  );
}

/** Where to look before opening a ticket: the docs and the community. */
export default function HelpLinks() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <HelpLinkCard
        href={SUPPORT_DOCS_URL}
        icon={<BookOpen />}
        title="Docs"
        description="Guides for upload, sharing and sync."
      />
      <HelpLinkCard
        href={COMMUNITY_URL}
        icon={<MessageCircle />}
        title="Community"
        description="Get help from our team and the community on Discord."
      />
    </div>
  );
}
