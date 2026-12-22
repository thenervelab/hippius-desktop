"use client";

import { FC, type ReactNode } from "react";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
import FeatureDisabledRedirect from "@/components/FeatureDisabledRedirect";
import SharedDrivesView from "@/components/page-sections/shared-drives/SharedDrivesView";
import SharedDriveOpenView from "@/components/page-sections/shared-drives/SharedDriveOpenView";
import { isDriveOpenInUrl } from "@/components/page-sections/drive/driveTrail";
import PageTop from "@/components/ui/page-top";
import { SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { useOsDropTarget } from "@/app/lib/drive/useOsDropTarget";

const SHARED_DRIVES_TITLE = "Shared Drives";

const renderTop = (actions?: ReactNode) => <PageTop title={SHARED_DRIVES_TITLE} actions={actions} />;

/**
 * `/shared-drives`: the drives this account shared and the ones shared with
 * it, behind the shared drives flag like every other shared drive surface.
 *
 * A row opens its drive on this page (`SharedDriveOpenView`), for as long as
 * the URL names one (`isDriveOpenInUrl`), so the trail and Back lead here.
 */
const SharedDrivesPage: FC = () => {
  const { getParam } = useUrlParams();
  const driveOpen = isDriveOpenInUrl(getParam);
  // The list names no drive, so a file dropped on it asks which drive to
  // upload to. An open drive registers its own target (its container).
  useOsDropTarget(
    !driveOpen && SHARED_DRIVES_ENABLED
      ? { destination: { kind: "choose" }, name: "Drive" }
      : null,
  );
  // The top bar names the page, with a drive open too, as on My Drive and
  // Starred; without it the bar kept the default "Welcome to Hippius Drive".
  return (
    <DashboardTitleWrapper mainText={SHARED_DRIVES_TITLE} info={PAGE_INFO.sharedDrives}>
      <FeatureDisabledRedirect enabled={SHARED_DRIVES_ENABLED}>
        {driveOpen && <SharedDriveOpenView header={renderTop()} />}
        {/* The list stays mounted, hidden, while a drive is open, so coming
            back to it keeps the tab and page it was left on (and does not
            load from scratch). `contents` keeps the wrapper out of the
            layout when it shows. Hidden by attribute AND class: `contents`
            is a utility, which beats the `[hidden]` base rule. */}
        <div
          data-testid="shared-drives-list"
          hidden={driveOpen}
          className={driveOpen ? "hidden" : "contents"}
        >
          <SharedDrivesView
            // Drawn by the view so "Share a drive" can sit in it and open the
            // view's own picker.
            renderHeader={renderTop}
          />
        </div>
      </FeatureDisabledRedirect>
    </DashboardTitleWrapper>
  );
};

export default SharedDrivesPage;
