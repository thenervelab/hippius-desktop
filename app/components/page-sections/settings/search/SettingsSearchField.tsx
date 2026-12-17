"use client";

import { useEffect, useRef, useState } from "react";
import { useAtom } from "jotai";
import { Search, X } from "lucide-react";

import cn from "@/app/lib/utils/cn";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";
import { isOtherModalOpen } from "@/components/sidebar/isOtherModalOpen";
import SearchShortcutHint from "@/components/sidebar/SearchShortcutHint";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { SETTINGS_SEARCH_RESULTS_ID, settingsSearchOptionId, useSettingsSearch } from "./settingsSearchState";

/** The field's glass, the Back button's above it. */
const GLASS =
  "border border-white/60 bg-white/60 shadow-bevel backdrop-blur-drive dark:border-white/10 dark:bg-white/10";

/**
 * Whether a key press is the Settings search's shortcut: Cmd K on a Mac,
 * Ctrl K elsewhere. Not F: Cmd F is the top bar's Search Files everywhere,
 * Settings included, and its field says so.
 */
export function isSettingsSearchShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  mac: boolean,
): boolean {
  if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey) return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/**
 * The Settings search field, at the top of the settings sidebar, under the
 * account: it stays put on every section, and sits over the sections it
 * searches. The results take the page's place while there is a query
 * (`SettingsSearchResults`).
 *
 * A combobox: the arrow keys move through the results without leaving the
 * field, Enter opens the one marked, Escape clears the field (then leaves
 * it). Cmd or Ctrl and K comes here from anywhere in Settings. On a folded
 * sidebar it is a search button that unfolds the sidebar.
 */
export default function SettingsSearchField() {
  const search = useSettingsSearch();
  const [collapsed, setCollapsed] = useAtom(sidebarCollapsedAtom);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mac] = useState(isMacPlatform);
  // Set while the sidebar unfolds for the shortcut or the button: the field
  // is drawn on the next render, then takes the focus.
  const [focusOnOpen, setFocusOnOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSettingsSearchShortcut(event, mac)) return;
      // Over a dialog the field would take the keys from it.
      if (isOtherModalOpen(document)) return;
      event.preventDefault();
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      } else {
        setCollapsed(false);
        setFocusOnOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mac, setCollapsed]);

  // Leaving Settings ends the search: coming back opens a section, not old results.
  const { clear } = search;
  useEffect(() => () => clear(), [clear]);

  useEffect(() => {
    if (!focusOnOpen || collapsed) return;
    inputRef.current?.focus();
    setFocusOnOpen(false);
  }, [focusOnOpen, collapsed]);

  if (collapsed) {
    return (
      <CustomTooltip2 className="w-full" tooltipContent="Search settings" side="right">
        <button
          type="button"
          aria-label="Search settings"
          onClick={() => {
            setCollapsed(false);
            setFocusOnOpen(true);
          }}
          className={cn(
            GLASS,
            "flex h-9 w-full items-center justify-center rounded-lg text-drive-icon transition-colors hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent dark:hover:bg-white/15",
          )}
        >
          <Search aria-hidden className="size-4" strokeWidth={2} />
        </button>
      </CustomTooltip2>
    );
  }

  const { query, setQuery, searching, hits, active, setActive, open } = search;
  const activeHit = active >= 0 ? hits[active] : undefined;

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (hits.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(Math.min(Math.max(active + step, 0), hits.length - 1));
    } else if (event.key === "Enter") {
      if (!activeHit) return;
      event.preventDefault();
      open(activeHit);
      inputRef.current?.blur();
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (query) setQuery("");
      else inputRef.current?.blur();
    }
  };

  return (
    <div
      role="search"
      className={cn(
        GLASS,
        "group flex h-9 w-full min-w-0 items-center gap-2 rounded-lg pl-2.5 pr-1.5 transition-colors",
        "focus-within:border-drive-accent focus-within:bg-white/80 dark:focus-within:border-drive-accent dark:focus-within:bg-white/15",
      )}
      onClick={() => inputRef.current?.focus()}
    >
      <Search aria-hidden className="size-4 shrink-0 text-drive-icon opacity-70" strokeWidth={2} />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Search settings"
        aria-expanded={searching}
        aria-controls={SETTINGS_SEARCH_RESULTS_ID}
        aria-autocomplete="list"
        aria-activedescendant={searching && activeHit ? settingsSearchOptionId(activeHit.entry.id) : undefined}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="Search settings"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
        className="h-full min-w-0 flex-1 bg-transparent text-body-03 text-drive-text outline-none placeholder:text-drive-text-subtle"
      />
      {query ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={(event) => {
            event.stopPropagation();
            setQuery("");
            inputRef.current?.focus();
          }}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-drive-icon hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40"
        >
          <X aria-hidden className="size-3.5" strokeWidth={2} />
        </button>
      ) : (
        <span aria-hidden className="shrink-0">
          <SearchShortcutHint letter="K" className="gap-0.5 px-1 text-body-04 text-drive-text-subtle" />
        </span>
      )}
    </div>
  );
}
