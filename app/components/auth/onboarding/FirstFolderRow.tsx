"use client";

import React from "react";
import { Folder } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { FirstFolderStep } from "./useFirstFolderStep";

/**
 * The tour's Sync step, for an account with no drive yet: the Hippius Drive
 * folder it will get, filled in, with Change and Not now. Nothing is drawn
 * until Rust has offered a folder, so an account with a drive (or a slow
 * answer) sees the step exactly as before.
 */
const FirstFolderRow = ({ step }: { step: FirstFolderStep }) => {
  const { offer, declined, error } = step;
  if (!offer) return null;

  return (
    <div className="flex flex-col gap-2" data-testid="first-folder">
      <div className="flex items-center gap-3 rounded-lg border border-drive-border bg-drive-surface px-3 py-2.5">
        <Folder className="size-4 shrink-0 text-drive-accent-link" aria-hidden />
        {declined ? (
          <p className="min-w-0 flex-1 text-body-03 text-drive-text-muted">No folder for now</p>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body-03 text-drive-text">{offer.name}</span>
            <span
              className="truncate font-mono text-body-04 text-drive-text-muted"
              title={offer.path}
            >
              {offer.display}
            </span>
          </div>
        )}
        {declined ? (
          <Button type="button" variant="secondary" size="xs" onClick={step.useIt}>
            Use it
          </Button>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <Button type="button" variant="ghost" size="xs" onClick={step.notNow}>
              Not now
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => void step.change()}
              aria-label={`Change where ${offer.name} goes`}
            >
              Change
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-body-04 text-drive-danger">
          {error}
        </p>
      )}
    </div>
  );
};

export default FirstFolderRow;
