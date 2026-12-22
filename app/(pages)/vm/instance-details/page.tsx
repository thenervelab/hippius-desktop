import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import InstanceDetails from "@/components/vm/instance-details";
import FeatureDisabledRedirect from "@/components/FeatureDisabledRedirect";
import { VM_FEATURE_ENABLED } from "@/app/lib/featureFlags";

import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Hippius Drive - VM Instance Details",
  description: "Manage your virtual machine instance",
};

export default function InstanceDetailsPage() {
  return (
    <FeatureDisabledRedirect enabled={VM_FEATURE_ENABLED}>
      <DashboardTitleWrapper
        mainText="Virtual Machines"
        subText="All virtual machines run in isolated enclaves with hardware-level encryption"
        info={null}
      >
        <div className="m-3">
          <InstanceDetails />
        </div>
      </DashboardTitleWrapper>
    </FeatureDisabledRedirect>
  );
}
