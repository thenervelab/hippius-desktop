import { Check, Copy as CopyIcon } from "lucide-react";

import type { ReshareOutcome } from "@/app/lib/tauri/shares";
import { Button } from "@/components/ui/button";
import { FramedDialog } from "@/components/ui/FramedDialog";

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
    <FramedDialog
      open={outcome !== null}
      onClose={onClose}
      title="New link ready"
      icon={<Check className="size-[18px] text-white" strokeWidth={2.5} />}
      borderClassName="bg-primary-50"
      iconBgClassName="bg-primary-50"
      maxWidth="max-w-[585px]"
      cardClassName="bg-white dark:bg-[#161616]"
      contentClassName="sm:w-[405px]"
    >
      <p className="mb-4 text-center text-sm text-grey-20 dark:text-grey-dark-700 font-geist">
        {outcome?.oldLinkRevoked
          ? "The old link no longer works. Send this one instead: it opens only this folder's files."
          : "The old link could not be turned off and still works. Revoke it from this page, then send this one."}
      </p>
      <input
        readOnly
        aria-label="New link"
        value={link?.shareUrl ?? ""}
        onFocus={(e) => e.currentTarget.select()}
        className="mb-3 w-full rounded-[8px] border border-grey-80 bg-white p-3 font-mono text-xs dark:border-[#494949] dark:bg-[#1f1f1f]"
      />
      {link?.password && (
        <>
          <p className="mb-1.5 text-xs font-medium text-grey-30 dark:text-grey-dark-700">Password</p>
          <input
            readOnly
            aria-label="New password"
            value={link.password}
            onFocus={(e) => e.currentTarget.select()}
            className="mb-1.5 w-full rounded-[8px] border border-grey-80 bg-white p-3 font-mono text-xs dark:border-[#494949] dark:bg-[#1f1f1f]"
          />
          <p className="mb-3 text-xs text-grey-50 dark:text-grey-dark-600">
            This link has a new password. Send it separately: it can&apos;t be shown again.
          </p>
        </>
      )}
      <Button
        variant="primary"
        size="auto"
        onClick={() => onCopy(link?.shareUrl ?? null)}
        className="h-[52px] w-full text-white"
      >
        <CopyIcon className="mr-2 size-4" />
        Copy link
      </Button>
      <Button
        variant="defaultStable"
        size="auto"
        onClick={onClose}
        className="mt-3 h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
      >
        Done
      </Button>
    </FramedDialog>
  );
}
