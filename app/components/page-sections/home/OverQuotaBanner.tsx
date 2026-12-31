"use client";

import React from "react";

import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useDriveSubscription } from "@/app/lib/hooks/api/useDriveSubscription";
import { readOnlyDate } from "@/app/components/page-sections/drive/service-status/readOnlyDate";
import { StatusBanner } from "@/app/components/page-sections/drive/service-status/DriveStatusBanner";
import { getOverQuotaBanner } from "@/app/components/page-sections/drive/service-status/driveStatusBannerState";

/**
 * Red danger bar above the Overview storage card when usage exceeds the
 * free allowance or a paid plan (typically after a downgrade).
 *
 * Uploads pause; over the free storage the drive goes read-only after the
 * window and the banner names the day when known. Same danger treatment as no-plan, a hard
 * upload block, not a soft billing warn. Distinct from
 * {@link NoStoragePlanBanner}, which is the access-key "no plan" path.
 * Renders nothing when the account is within capacity.
 */
const OverQuotaBanner: React.FC<{ className?: string }> = ({ className }) => {
  const { data: overview } = useStorageOverview();
  const { data: subscription } = useDriveSubscription();

  return (
    <StatusBanner
      banner={getOverQuotaBanner({
        capacitySource: overview?.source,
        overDisplay: overview?.overDisplay,
        readOnly: readOnlyDate(subscription, overview?.source),
      })}
      className={className}
    />
  );
};

export default OverQuotaBanner;
