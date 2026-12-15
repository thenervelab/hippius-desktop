"use client";

import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui";
import { CANCEL, CREATING_LINK } from "./copy";

/**
 * Wait state for a folder mint: one metadata POST with no encrypt/upload
 * phases (console `MintingBody` parity), so a plain spinner — a progress
 * bar here would imply work that isn't happening.
 */
export default function MintingBody({
  filename,
  onCancel,
}: {
  filename: string;
  onCancel: () => void;
}) {
  return (
    <div className="font-geist">
      <div className="mb-6 flex flex-col gap-3">
        <div className="flex items-center gap-2 text-sm font-medium text-grey-20 dark:text-grey-dark-800">
          <Loader2 className="size-4 animate-spin" />
          <span>{CREATING_LINK}</span>
        </div>
        <p
          className="break-all text-sm text-grey-20 dark:text-grey-dark-800"
          title={filename}
        >
          {filename}
        </p>
      </div>

      <Button
        type="button"
        variant="defaultStable"
        size="auto"
        onClick={onCancel}
        className="h-[52px] w-full rounded-[6px] text-base font-normal tracking-[-0.36px]"
      >
        {CANCEL}
      </Button>
    </div>
  );
}
