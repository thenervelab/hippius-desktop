"use client";

/**
 * The "?" in the top bar, beside the bell: the ways to get an answer, as in
 * the Drive web app's help menu. Support is this app's Help page; the docs
 * open in the browser. Radix's menu gives the button its aria-haspopup and
 * aria-expanded, the arrow keys, Escape, outside click and focus back on the
 * button when it closes.
 */

import { usePathname, useRouter } from "next/navigation";
import { CircleHelp } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import {
  TOP_BAR_ICON_BUTTON_CLASS,
  TOP_BAR_ICON_BUTTON_CURRENT_CLASS,
  TOP_BAR_ICON_CLASS,
} from "@/components/dashboard-title-wrapper/notifications-menu/NotificationIconButton";
import { openAppLink } from "@/app/lib/utils/links";
import cn from "@/app/lib/utils/cn";
import { isOnRoute } from "./isOnRoute";

export const HELP_MENU_LABEL = "Help";

/** The docs' front page, where the Drive web app's menu sends people too. */
export const DOCS_URL = "https://docs.hippius.com/";

/** This app's Help page: the support tickets. */
export const SUPPORT_ROUTE = "/support";

/** A glyph's paths in the tile's 30-unit space; a `cut` is drawn in the tile's face colour. */
type GlyphPath = { d: string; cut?: number };

/** The Drive web app's help menu glyphs: a speech bubble, and an open book. */
const GLYPHS: Record<"support" | "docs", GlyphPath[]> = {
  support: [
    {
      d: "M9 8H21C22.105 8 23 8.895 23 10V17.6C23 18.705 22.105 19.6 21 19.6H13.2L9.6 22.6C9.14 22.98 8.44 22.66 8.44 22.06V19.53C7.6 19.28 7 18.51 7 17.6V10C7 8.895 7.895 8 9 8Z",
    },
    { d: "M11.4 13.8H11.41M15 13.8H15.01M18.6 13.8H18.61", cut: 1.7 },
  ],
  docs: [
    {
      d: "M7 9.4C7 8.627 7.627 8 8.4 8H11.6C13.477 8 15 9.523 15 11.4V22.2C15 21.316 14.284 20.6 13.4 20.6H8.4C7.627 20.6 7 19.973 7 19.2V9.4Z",
    },
    {
      d: "M23 9.4C23 8.627 22.373 8 21.6 8H18.4C16.523 8 15 9.523 15 11.4V22.2C15 21.316 15.716 20.6 16.6 20.6H21.6C22.373 20.6 23 19.973 23 19.2V9.4Z",
    },
    { d: "M15 11.4V21.6", cut: 1.2 },
  ],
};

export type HelpMenuEntry = {
  title: string;
  description: string;
  glyph: keyof typeof GLYPHS;
  /** An in-app route, or an https link that opens in the browser. */
  target: { route: string } | { url: string };
};

/** Same entries, words and order as the Drive web app's menu. */
export const HELP_MENU_ENTRIES: HelpMenuEntry[] = [
  {
    title: "Support",
    description: "Get help with your account, billing or a bug.",
    glyph: "support",
    target: { route: SUPPORT_ROUTE },
  },
  {
    title: "Docs",
    description: "Guides, API reference and setup.",
    glyph: "docs",
    target: { url: DOCS_URL },
  },
];

/** A 30px face in a 2px frame, the glyph grey, blue while its row is highlighted. */
function GlyphTile({ paths }: { paths: GlyphPath[] }) {
  return (
    <span
      aria-hidden
      className="relative mt-0.5 block size-[30px] shrink-0 rounded-[2.53px] border-2 border-drive-chip-border bg-drive-surface text-drive-text-label transition-colors group-data-[highlighted]:text-drive-accent"
    >
      {/* `!`: the menu row sizes every icon to 16px with a descendant
          selector, which outranks a plain class on the svg. */}
      <svg className="absolute -inset-[2px] !size-[30px]" fill="none" viewBox="0 0 30 30">
        {paths.map(({ d, cut }) =>
          cut ? (
            <path
              key={d}
              d={d}
              className="stroke-drive-surface"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={cut}
            />
          ) : (
            <path key={d} d={d} fill="currentColor" />
          ),
        )}
      </svg>
    </span>
  );
}

export default function HelpMenu() {
  const router = useRouter();
  const onHelpPage = isOnRoute(usePathname(), SUPPORT_ROUTE);

  const open = (entry: HelpMenuEntry) => {
    if ("route" in entry.target) {
      router.push(entry.target.route);
    } else {
      void openAppLink(entry.target.url);
    }
  };

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="noStyle"
          aria-label={HELP_MENU_LABEL}
          title={HELP_MENU_LABEL}
          data-testid="help-menu-trigger"
          data-current={onHelpPage ? "" : undefined}
          className={cn(
            TOP_BAR_ICON_BUTTON_CLASS,
            onHelpPage && TOP_BAR_ICON_BUTTON_CURRENT_CLASS,
            "data-[state=open]:bg-[rgba(0,0,0,0.12)] dark:data-[state=open]:bg-white/15",
          )}
        >
          <CircleHelp aria-hidden className={TOP_BAR_ICON_CLASS} strokeWidth={2} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side="bottom"
        sideOffset={8}
        aria-label={HELP_MENU_LABEL}
        data-testid="help-menu"
        // Drive's 320px, 3px in from the edge, so each line fits on one row.
        className="w-[320px] max-w-[calc(100vw-1rem)] rounded-lg p-[3px]"
      >
        {HELP_MENU_ENTRIES.map((entry) => (
          <DropdownMenuItem
            key={entry.title}
            onSelect={() => open(entry)}
            className="group items-start gap-3 py-2.5"
          >
            <GlyphTile paths={GLYPHS[entry.glyph]} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-body-03 text-drive-text">
                {entry.title}
                {"url" in entry.target ? (
                  <span className="sr-only"> (opens in your browser)</span>
                ) : null}
              </span>
              <span className="text-[12.5px] font-normal leading-4 text-drive-text-muted">
                {entry.description}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
