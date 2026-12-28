"use client";

import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";

import { API_TOKEN_FEATURE_ENABLED, SCREEN_CAPTURE_ENABLED, VPN_FEATURE_ENABLED } from "@/app/lib/featureFlags";
import { captureSupportedAtom } from "@/app/lib/capture/captureFlow";
import {
  driveTrashEnabledAtom,
  shareEventNotificationsEnabledAtom,
  shareLinkNotificationsEnabledAtom,
  shareNotificationsEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import {
  flattenHits,
  searchSettings,
  type SettingsSearchContext,
  type SettingsSearchGroup,
  type SettingsSearchHit,
} from "@/app/lib/settings/settingsSearch";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import { filterSettingsNavItems, type SettingsSection } from "@/components/sidebar/settingsNavGating";
import { settingsNavItems } from "@/components/sidebar/settingsNavItems";

/**
 * The Settings search, shared by its field (top of the settings sidebar) and
 * its results (the page, in place of the section while there is a query).
 */

/** What is typed in the field. Cleared when a result is opened. */
export const settingsSearchQueryAtom = atom("");

/** Which result the arrow keys are on, by its place in the list. */
export const settingsSearchActiveAtom = atom(0);

/**
 * The row a result opened: the page scrolls to it and lights it up once it
 * is drawn. `at` tells two openings of one row apart.
 */
export const settingSpotlightAtom = atom<{ id: string; at: number } | null>(null);

/** The id of the results list, for the field's `aria-controls`. */
export const SETTINGS_SEARCH_RESULTS_ID = "settings-search-results";

/** The element id of one result, for the field's `aria-activedescendant`. */
export function settingsSearchOptionId(settingId: string): string {
  return `settings-search-option-${settingId}`;
}

/** The sections the sidebar lists, in its order, with their names. */
export function useSearchableSections(): { section: SettingsSection; label: string }[] {
  const captureSupported = useAtomValue(captureSupportedAtom);
  return useMemo(
    () =>
      filterSettingsNavItems(settingsNavItems, {
        vpnEnabled: VPN_FEATURE_ENABLED,
        apiTokenEnabled: API_TOKEN_FEATURE_ENABLED,
        captureEnabled: SCREEN_CAPTURE_ENABLED && captureSupported,
      }).map(({ section, label }) => ({ section, label })),
    [captureSupported],
  );
}

/** Whether each row is drawn here, from the same gates the rows use. */
function useSearchContext(sections: { section: SettingsSection }[]): SettingsSearchContext {
  const trash = useAtomValue(driveTrashEnabledAtom);
  const linkEmails = useAtomValue(shareNotificationsEnabledAtom);
  const visitEmails = useAtomValue(shareLinkNotificationsEnabledAtom);
  const eventEmails = useAtomValue(shareEventNotificationsEnabledAtom);
  return useMemo(
    () => ({
      sections: new Set(sections.map((s) => s.section)),
      mac: isMacPlatform(),
      trash,
      linkEmails,
      visitEmails: linkEmails && visitEmails,
      eventEmails: linkEmails && eventEmails,
    }),
    [sections, trash, linkEmails, visitEmails, eventEmails],
  );
}

export interface SettingsSearch {
  query: string;
  setQuery: (query: string) => void;
  /** Whether a query is typed: the page shows results instead of the section. */
  searching: boolean;
  groups: SettingsSearchGroup[];
  hits: SettingsSearchHit[];
  /** The active result's place in `hits`, kept inside the list. */
  active: number;
  setActive: (index: number) => void;
  sections: { section: SettingsSection; label: string }[];
  /** Opens a result: its section, then the row, lit up. Clears the query. */
  open: (hit: SettingsSearchHit) => void;
  /** Leaves the search for a section, as its sidebar entry does. */
  clear: () => void;
}

export function useSettingsSearch(): SettingsSearch {
  const router = useRouter();
  const [query, setQueryValue] = useAtom(settingsSearchQueryAtom);
  const [activeValue, setActive] = useAtom(settingsSearchActiveAtom);
  const setSpotlight = useSetAtom(settingSpotlightAtom);
  const sections = useSearchableSections();
  const context = useSearchContext(sections);
  const groups = useMemo(() => searchSettings(query, context, sections), [query, context, sections]);
  const hits = useMemo(() => flattenHits(groups), [groups]);
  const active = hits.length === 0 ? -1 : Math.min(Math.max(activeValue, 0), hits.length - 1);

  const setQuery = useCallback(
    (next: string) => {
      setQueryValue(next);
      // A new query starts at its first result.
      setActive(0);
    },
    [setQueryValue, setActive],
  );

  const clear = useCallback(() => setQuery(""), [setQuery]);

  const open = useCallback(
    (hit: SettingsSearchHit) => {
      setQuery("");
      setSpotlight({ id: hit.entry.id, at: Date.now() });
      router.replace(`/settings?section=${hit.entry.section}`);
    },
    [router, setQuery, setSpotlight],
  );

  return {
    query,
    setQuery,
    searching: query.trim() !== "",
    groups,
    hits,
    active,
    setActive,
    sections,
    open,
    clear,
  };
}
