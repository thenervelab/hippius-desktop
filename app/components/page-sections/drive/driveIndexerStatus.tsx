import React, { FC } from "react";
import Banner from "@/components/ui/Banner";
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
    <Banner tone="danger" role="alert" title="Couldn't load your storage total" className="mb-3.5">
      {loadFailureCopy(error)}
    </Banner>
  );
};
