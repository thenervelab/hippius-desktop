"use client";

import { Copy as CopyIcon } from "lucide-react";

import type { ReshareOutcome } from "@/app/lib/tauri/shares";
import LinkField from "@/components/page-sections/drive/share-link/LinkField";
import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";

const FIELD_VALUE = "min-w-0 flex-1 truncate bg-transparent text-body-03 text-drive-text outline-none";

/**
 * The link a reshare made, shown once: a new password is never stored, so
 * this is the only time the app can show it. Says whether the old link still
 * works, since Rust reports a revoke that failed rather than losing the new
 * link to an error.
 */
export default function ReshareDoneDialog({
  outcome,
  onClose,
  onCopy,
}: {
  outcome: ReshareOutcome | null;
  onClose: () => void;
  onCopy: (url: string | null) => void;
}) {
  const link = outcome?.link;
  return (
    <Dialog
      open={outcome !== null}
      onClose={onClose}
      header="band"
      size="panel"
      title="New link ready"
      footer={
        <>
          <Button type="button" variant="secondary" size="xs" onClick={onClose}>
            Done
          </Button>
          <Button type="button" variant="primary" size="xs" onClick={() => onCopy(link?.shareUrl ?? null)}>
            <CopyIcon className="size-3.5" aria-hidden />
            Copy link
          </Button>
        </>
      }
    >
      <p className="text-body-03 text-drive-text-muted">
        {outcome?.oldLinkRevoked
          ? "The old link no longer works. Send this one instead: it opens only this folder's files."
          : "The old link could not be turned off and still works. Revoke it from this page, then send this one."}
      </p>
      <LinkField>
        <input
          readOnly
          aria-label="New link"
          value={link?.shareUrl ?? ""}
          onFocus={(e) => e.currentTarget.select()}
          className={FIELD_VALUE}
        />
      </LinkField>
      {link?.password && (
        <div className="flex flex-col gap-1.5">
          <p className="text-body-03 text-drive-text-menu">Password</p>
          <LinkField>
            <input
              readOnly
              aria-label="New password"
              value={link.password}
              onFocus={(e) => e.currentTarget.select()}
              className={`${FIELD_VALUE} font-mono`}
            />
          </LinkField>
          <p className="text-body-04 text-drive-text-muted">
            This link has a new password. Send it separately: it can&apos;t be shown again.
          </p>
        </div>
      )}
    </Dialog>
  );
}
