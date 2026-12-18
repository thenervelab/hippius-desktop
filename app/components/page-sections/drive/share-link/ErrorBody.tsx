"use client";

import { AlertCircle } from "lucide-react";

import { Button } from "@/components/ui";
import { CLOSE, CREATE_FAILED, TRY_AGAIN } from "./copy";
import DialogFooter from "./DialogFooter";
import ItemLine from "./ItemLine";

export default function ErrorBody({
  message,
  filename,
  onRetry,
  onClose,
}: {
  message: string;
  // Shown when known (Finder share sends it on `finder:share-failed`; the in-app
  // flow has the file) so the user sees which file failed, not just the error.
  filename?: string;
  // Undefined for a Finder-minted share — there is no in-app retry path, so the
  // "Try again" button is omitted rather than shown as a dead control.
  onRetry?: () => void;
  onClose: () => void;
}) {
  return (
    <>
      {filename && <ItemLine name={filename} />}
      <div className="flex items-start gap-2 rounded-lg border border-drive-danger/30 bg-drive-danger-soft p-3">
        <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-drive-danger" />
        <div className="min-w-0 flex-1">
          <p className="text-body-03 text-drive-danger">{CREATE_FAILED}</p>
          <p className="mt-0.5 break-words text-body-04 text-drive-text-body">{message}</p>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="secondary" size="xs" onClick={onClose}>
          {CLOSE}
        </Button>
        {onRetry && (
          <Button type="button" variant="primary" size="xs" onClick={onRetry}>
            {TRY_AGAIN}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
