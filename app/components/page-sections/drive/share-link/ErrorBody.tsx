"use client";

import { AlertCircle } from "lucide-react";

import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { CLOSE, CREATE_FAILED, TRY_AGAIN } from "./copy";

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
    <div className="font-geist">
      <div className="mb-6 flex items-start gap-2 rounded-md border border-error-90 bg-error-100/40 px-3 py-2.5 dark:border-error-30/60 dark:bg-error-30/10">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-error-70" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-error-70">
            {CREATE_FAILED}
          </p>
          {filename && (
            <p
              className="mt-1 break-all text-sm text-grey-20 dark:text-grey-dark-800"
              title={filename}
            >
              {filename}
            </p>
          )}
          <p className="mt-1 break-words text-xs text-grey-50 dark:text-grey-dark-600">
            {message}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {onRetry && (
          <Button
            type="button"
            variant="primary"
            size="auto"
            onClick={onRetry}
            className={cn(
              "h-[52px] w-full rounded-[6px] border text-base font-normal tracking-[-0.36px]",
              "border-[#3167DD] bg-[#3167DD] text-white",
              "hover:bg-[#2454c4] hover:border-[#2454c4]",
              "dark:hover:bg-[#2a5ad0] dark:hover:border-[#2a5ad0]",
            )}
          >
            {TRY_AGAIN}
          </Button>
        )}
        <Button
          type="button"
          variant="defaultStable"
          size="auto"
          onClick={onClose}
          className="h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
        >
          {CLOSE}
        </Button>
      </div>
    </div>
  );
}
