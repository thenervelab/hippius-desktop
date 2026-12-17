"use client";

import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Activity, ArrowUpRight, BookOpen, MessageCircle } from "lucide-react";

import { useServiceStatus } from "@/app/lib/hooks/useServiceStatus";
import type { ServiceState } from "@/app/lib/tauri/serviceStatus";
import { cn } from "@/lib/utils";

/** The guides, the same page the Drive web app's Help links to. */
export const DOCS_URL = "https://docs.hippius.com/use/drive";

/** Where Hippius users talk to each other. */
export const COMMUNITY_URL = "https://discord.hippius.com";

/** The full status page. */
export const STATUS_URL = "https://status.hippius.com/";

function HelpLinkCard({
  href,
  icon,
  title,
  description,
}: {
  href: string;
  icon: ReactNode;
  title: string;
  description: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => void openUrl(href)}
      className="group flex min-w-0 flex-row items-start gap-3 rounded-panel border border-drive-border bg-drive-surface p-4 text-left shadow-bevel transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 sm:flex-col"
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
        <span className="text-body-03 text-drive-text-muted">{description}</span>
      </span>
    </button>
  );
}

const STATE_LINE: Record<ServiceState, { text: string; dot: string }> = {
  operational: { text: "All systems normal", dot: "bg-drive-success" },
  degraded: { text: "Some services are slow", dot: "bg-drive-warning" },
  outage: { text: "Service outage", dot: "bg-drive-danger-solid" },
  unknown: { text: "Status unavailable", dot: "bg-drive-text-muted" },
};

/** The live state, from Rust's read of the status page; a 16px gap until it answers. */
function StatusLine() {
  const state = useServiceStatus();
  if (!state) return <span aria-hidden className="block h-4" />;
  const { text, dot } = STATE_LINE[state];
  return (
    <span className="flex items-center gap-2" data-testid="service-state" data-state={state}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dot)} />
      {text}
    </span>
  );
}

/**
 * Where to look before opening a ticket: the docs, the community and the
 * status page, as the Drive web app's Help page has them. The status card
 * says how things are now and opens the full page.
 */
export default function HelpLinks() {
  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
      <HelpLinkCard href={DOCS_URL} icon={<BookOpen />} title="Docs" description="Guides for upload, sharing and sync." />
      <HelpLinkCard
        href={COMMUNITY_URL}
        icon={<MessageCircle />}
        title="Community"
        description="Get help from our team and the community on Discord."
      />
      <HelpLinkCard href={STATUS_URL} icon={<Activity />} title="System status" description={<StatusLine />} />
    </div>
  );
}
