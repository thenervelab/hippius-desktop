import React, { FC } from "react";
import { ShieldAlert } from "lucide-react";
import { hasUserFacingCopy, loadFailureCopy } from "@/lib/utils/errorUtils";

/**
 * Shown in the Files header in place of a size or count the indexer could
 * not provide, so a failed load never reads as a real "0 B" / "0 files".
 */
export const STATS_UNAVAILABLE = "—";

/**
 * The first indexer error the user can act on (session rejected, keychain
 * locked), or null. Other failures only blank the header stats; they get no
 * banner because there is nothing for the user to do.
 */
export function pickIndexerBannerError(...errors: unknown[]): unknown {
  return errors.find(hasUserFacingCopy) ?? null;
}

/** Banner above the Files list naming why storage metrics are missing. */
export const DriveIndexerBanner: FC<{ error: unknown }> = ({ error }) => {
  if (!error) return null;
  return (
    <div
      role="alert"
      className="flex items-center gap-3 rounded-xl border border-red-200/70 bg-red-50 px-4 py-3 mb-4 dark:border-red-400/20 dark:bg-red-500/[0.08]"
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-600 dark:bg-red-500/15 dark:text-red-400">
        <ShieldAlert className="size-[18px]" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-red-900 dark:text-red-200">
          Couldn&apos;t load storage metrics
        </p>
        <p className="text-xs mt-0.5 text-red-700/90 dark:text-red-300/75">
          {loadFailureCopy(error)}
        </p>
      </div>
    </div>
  );
};
