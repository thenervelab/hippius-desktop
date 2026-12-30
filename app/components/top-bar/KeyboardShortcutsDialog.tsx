"use client";

import { useState } from "react";

import Dialog from "@/components/ui/Dialog";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import { keyboardShortcutGroups } from "./keyboardShortcuts";

/**
 * Help, Keyboard shortcuts: every shortcut in one short list, so nobody has
 * to find them by accident. Opened from the "?" menu. The app's plain
 * dialog; a label wraps before the keys beside it are pushed out of the card.
 */
export default function KeyboardShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mac] = useState(isMacPlatform);

  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" size="md">
      <div className="flex flex-col gap-5">
        {keyboardShortcutGroups(mac).map((group) => (
          <section key={group.title} aria-label={group.title} className="flex flex-col gap-1">
            <h3 className="text-[11px] font-medium uppercase tracking-[0.04em] text-drive-text-subtle">{group.title}</h3>
            <dl className="flex flex-col">
              {group.rows.map((row) => (
                <div key={row.action} className="flex items-center justify-between gap-4 py-1.5">
                  <dt className="min-w-0 text-body-03 text-drive-text">{row.action}</dt>
                  <dd className="flex shrink-0 items-center gap-1">
                    {row.keys.map((key) => (
                      <kbd
                        key={key}
                        className="min-w-6 rounded-md border border-drive-border bg-drive-muted px-1.5 py-0.5 text-center font-sans text-[12px] font-medium leading-4 text-drive-text-label"
                      >
                        {key}
                      </kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
