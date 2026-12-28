"use client";

import { ChevronRight } from "lucide-react";

import { settingsCount, type MarkedPart } from "@/app/lib/settings/settingsSearch";
import cn from "@/app/lib/utils/cn";
import { settingsNavItems } from "@/components/sidebar/settingsNavItems";
import {
  SETTINGS_BAND_CLASS,
  SETTINGS_HEAD_CLASS,
  SettingLabel,
  SettingNote,
} from "../SettingRow";
import { SETTINGS_SEARCH_RESULTS_ID, settingsSearchOptionId, useSettingsSearch } from "./settingsSearchState";

const SECTION_ICON = new Map(settingsNavItems.map((item) => [item.section, item.icon]));

/** A title or line with the words that matched marked. */
function Marked({ parts }: { parts: MarkedPart[] }) {
  return (
    <>
      {parts.map((part, i) =>
        part.marked ? (
          <mark key={i} className="rounded-[3px] bg-drive-accent-soft px-px text-inherit">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

/**
 * What the Settings search found, in place of the section while there is a
 * query: one band per section, in the sidebar's order, under its name, and
 * in it the rows that matched, with the words marked and the band they are
 * in. A click, or Enter in the field, opens the row in its section.
 *
 * A listbox the field drives (`aria-activedescendant`); the count is said
 * once per change in a polite status line.
 */
export default function SettingsSearchResults() {
  const { query, groups, hits, active, setActive, open, sections } = useSettingsSearch();
  const label = new Map(sections.map((s) => [s.section, s.label]));
  const quoted = `“${query.trim()}”`;
  const status =
    hits.length === 0 ? `No settings match ${quoted}.` : `${settingsCount(hits.length)} match ${quoted}`;

  return (
    <>
      <header className={SETTINGS_HEAD_CLASS}>
        <h1 className="min-w-0 truncate text-title text-drive-text">Search results</h1>
        {hits.length > 0 && (
          <span aria-hidden className="shrink-0 text-body-03 text-drive-text-muted">
            {settingsCount(hits.length)}
          </span>
        )}
      </header>
      <p role="status" className="sr-only">
        {status}
      </p>

      {hits.length === 0 ? (
        <div className={SETTINGS_BAND_CLASS}>
          <SettingNote>{status}</SettingNote>
        </div>
      ) : (
        <div id={SETTINGS_SEARCH_RESULTS_ID} role="listbox" aria-label="Settings that match" className="flex flex-col">
          {groups.map((group) => {
            const headingId = `${SETTINGS_SEARCH_RESULTS_ID}-${group.section}`;
            return (
              <section
                key={group.section}
                role="group"
                aria-labelledby={headingId}
                className={cn(SETTINGS_BAND_CLASS, "gap-2")}
              >
                <SettingLabel id={headingId} icon={SECTION_ICON.get(group.section)}>
                  {label.get(group.section) ?? group.section}
                </SettingLabel>
                {group.hits.map((hit) => {
                  const index = hits.indexOf(hit);
                  const selected = index === active;
                  return (
                    <div
                      key={hit.entry.id}
                      id={settingsSearchOptionId(hit.entry.id)}
                      role="option"
                      aria-selected={selected}
                      data-active={selected || undefined}
                      onMouseMove={() => {
                        if (!selected) setActive(index);
                      }}
                      // Not a focus target: the focus stays in the field,
                      // which reads the marked result out.
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => open(hit)}
                      className={cn(
                        "-mx-2.5 flex cursor-pointer items-center justify-between gap-6 rounded-lg px-2.5 py-2 transition-colors",
                        "data-[active]:bg-drive-row-active",
                        // A row's 640px, and the 10px either side its tint takes.
                        "max-w-[660px]",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 flex-col">
                        <p className="break-words text-body-02 text-drive-text">
                          <Marked parts={hit.title} />
                        </p>
                        {hit.description && (
                          <p className="text-body-03 text-drive-text-muted">
                            <Marked parts={hit.description} />
                          </p>
                        )}
                      </div>
                      <span className="flex shrink-0 items-center gap-1 text-body-04 text-drive-text-subtle">
                        {hit.entry.group}
                        <ChevronRight aria-hidden className="size-3.5" strokeWidth={2} />
                      </span>
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
