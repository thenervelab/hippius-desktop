"use client";

import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui";
import { CANCEL, CREATING_LINK } from "./copy";
import DialogFooter from "./DialogFooter";
import ItemLine from "./ItemLine";

/**
 * Wait state for a folder mint: one metadata POST with no encrypt/upload
 * phases (web app parity), so a plain spinner: a progress bar here would
 * imply work that isn't happening.
 */
export default function MintingBody({
  filename,
  onCancel,
}: {
  filename: string;
  onCancel: () => void;
}) {
  return (
    <>
      <ItemLine name={filename} />
      <div className="flex items-center gap-2 py-2 text-body-03 text-drive-text-muted">
        <Loader2 aria-hidden className="size-4 animate-spin" />
        <span>{CREATING_LINK}</span>
      </div>
      <DialogFooter>
        <Button type="button" variant="secondary" size="xs" onClick={onCancel}>
          {CANCEL}
        </Button>
      </DialogFooter>
    </>
  );
}
