"use client";

import React, { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

import { CopyText } from "@/components/ui";
import { cn } from "@/app/lib/utils";
import { fileTrackerUrl } from "@/lib/utils/arionContentHash";

/**
 * A hash shown as a link to its File Tracker page: muted at rest, the accent
 * with an underline on hover and keyboard focus.
 */
export const HASH_LINK =
  "min-w-0 cursor-pointer text-left text-drive-text-muted underline-offset-2 hover:text-drive-accent hover:underline focus-visible:text-drive-accent focus-visible:underline focus-visible:outline-none";

/** Parts shown before "Show all". */
export const PARTS_PREVIEW = 3;

/** A hash with its middle left out: `edge` characters of its start, and of its end. */
export const shortHash = (hash: string, edge = 8) =>
  hash.length > edge * 2 + 2 ? `${hash.slice(0, edge)}…${hash.slice(-edge)}` : hash;

/**
 * A file stored in parts: "<N> parts", then the first few part hashes, each
 * with copy and a File Tracker link, and "Show all" to list every part in
 * place with its own scroll.
 */
const ArionHashParts: React.FC<{ partHashes: string[] }> = ({ partHashes }) => {
  const [showAll, setShowAll] = useState(false);
  const count = partHashes.length;
  const shown = showAll ? partHashes : partHashes.slice(0, PARTS_PREVIEW);

  const openPart = async (hash: string) => {
    try {
      await openUrl(fileTrackerUrl(hash));
    } catch (err) {
      console.error("Failed to open File Tracker:", err);
    }
  };

  return (
    <div className="flex w-full flex-col gap-[6px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex shrink-0 items-center rounded-full border border-drive-accent/30 bg-drive-accent/10 px-2 py-px text-body-04 text-drive-accent">
          {count} parts
        </span>
        <span className="text-body-04 text-drive-text-muted">
          spread across the Hippius network
        </span>
      </div>

      <ul
        aria-label="Arion Hash of each part"
        data-testid="arion-hash-parts"
        className={cn(
          "flex w-full flex-col rounded-md border border-drive-border",
          showAll && "max-h-[236px] overflow-y-auto",
        )}
      >
        {shown.map((hash, i) => (
          <li
            key={`${i}-${hash}`}
            className="grid grid-cols-[42px_minmax(0,1fr)_auto] items-center gap-1 border-b border-drive-border py-1 pl-2.5 pr-1 last:border-b-0"
          >
            <span className="text-body-04 tabular-nums text-drive-text-muted">
              Part {i + 1}
            </span>
            <CopyText
              text={hash}
              title={`Copy part ${i + 1} hash`}
              toastMessage="Arion Hash Copied Successfully!"
              className="min-w-0"
              copyIconClassName="size-[14px]"
              checkIconClassName="size-[14px]"
            >
              <button
                type="button"
                onClick={() => void openPart(hash)}
                title={hash}
                aria-label={`Open part ${i + 1} on File Tracker`}
                className={cn("truncate font-mono text-body-04", HASH_LINK)}
              >
                {shortHash(hash)}
              </button>
            </CopyText>
            <button
              type="button"
              onClick={() => void openPart(hash)}
              aria-label={`View part ${i + 1} on File Tracker`}
              title="View on File Tracker"
              className="flex size-[24px] items-center justify-center rounded-md text-drive-accent hover:bg-drive-row-active focus-visible:bg-drive-row-active focus-visible:outline-none"
            >
              <ArrowUpRight className="size-3.5" strokeWidth={2.25} />
            </button>
          </li>
        ))}
      </ul>

      {count > PARTS_PREVIEW ? (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="w-fit text-body-03 text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none"
        >
          {showAll ? "Show fewer" : `Show all ${count} parts`}
        </button>
      ) : null}
    </div>
  );
};

export default ArionHashParts;
