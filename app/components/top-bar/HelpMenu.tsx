"use client";

/**
 * The "?" in the top bar, beside the bell: the ways to get an answer, as in
 * the Drive web app's help menu. Help is this app's Help page (the same name
 * as the sidebar's), the docs open in the browser, and Keyboard shortcuts
 * lists every key the app answers. One line each, no helper text. Radix's
 * menu gives the button its aria-haspopup and aria-expanded, the arrow keys,
 * Escape, outside click and focus back on the button when it closes.
 */

import { usePathname, useRouter } from "next/navigation";
import { CircleHelp } from "lucide-react";
import { useState } from "react";

import KeyboardShortcutsDialog from "./KeyboardShortcutsDialog";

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

/** The Drive web app's help menu glyphs: a speech bubble, an open book, and a keyboard. */
const GLYPHS: Record<"support" | "docs" | "keys", GlyphPath[]> = {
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
  keys: [
    {
      d: "M8 9.5H22C23.105 9.5 24 10.395 24 11.5V18.5C24 19.605 23.105 20.5 22 20.5H8C6.895 20.5 6 19.605 6 18.5V11.5C6 10.395 6.895 9.5 8 9.5Z",
    },
    { d: "M9.6 13H9.61M12.8 13H12.81M16 13H16.01M19.2 13H19.21M11.5 17H18.5", cut: 1.5 },
  ],
};

export type HelpMenuEntry = {
  title: string;
  glyph: keyof typeof GLYPHS;
  /** An in-app route, an https link that opens in the browser, or the shortcuts list. */
  target: { route: string } | { url: string } | { shortcuts: true };
};

/** The Drive web app's two entries, then the desktop's own shortcuts list. */
export const HELP_MENU_ENTRIES: HelpMenuEntry[] = [
  { title: "Help", glyph: "support", target: { route: SUPPORT_ROUTE } },
  { title: "Docs", glyph: "docs", target: { url: DOCS_URL } },
  { title: "Keyboard shortcuts", glyph: "keys", target: { shortcuts: true } },
];

/** A 30px face in a 2px frame, the glyph grey, blue while its row is highlighted. */
function GlyphTile({ paths }: { paths: GlyphPath[] }) {
  return (
    <span
      aria-hidden
      className="relative block size-[30px] shrink-0 rounded-[2.53px] border-2 border-drive-chip-border bg-drive-surface text-drive-text-label transition-colors group-data-[highlighted]:text-drive-accent"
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

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const open = (entry: HelpMenuEntry) => {
    if ("route" in entry.target) {
      router.push(entry.target.route);
    } else if ("url" in entry.target) {
      void openAppLink(entry.target.url);
    } else {
      setShortcutsOpen(true);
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
        // 3px in from the edge, as on Drive; one line per entry needs no more width.
        className="w-[240px] max-w-[calc(100vw-1rem)] rounded-lg p-[3px]"
      >
        {HELP_MENU_ENTRIES.map((entry) => (
          <DropdownMenuItem
            key={entry.title}
            onSelect={() => open(entry)}
            className="group items-center gap-3 py-1.5"
          >
            <GlyphTile paths={GLYPHS[entry.glyph]} />
            <span className="min-w-0 flex-1 text-body-03 text-drive-text">
              {entry.title}
              {"url" in entry.target ? (
                <span className="sr-only"> (opens in your browser)</span>
              ) : null}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
      {/* Portalled like every dialog; inside the menu's root only so the
          component returns one element. */}
      <KeyboardShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </DropdownMenu>
  );
}
