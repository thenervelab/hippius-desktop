import Support from "@/app/components/page-sections/support";
import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Hippius Drive - Support",
  description: "View and manage your support tickets",
};

const SupportPage: React.FC = () => (
  <DashboardTitleWrapper mainText="Help and Support" info={PAGE_INFO.help}>
    <Support />
  </DashboardTitleWrapper>
);

export default SupportPage;
