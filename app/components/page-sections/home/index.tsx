import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import PageHeader from "./PageHeader";
import StorageOverviewCard from "./storage-overview";
import UploadSources from "./UploadSources";
import NoStoragePlanBanner from "./NoStoragePlanBanner";
import OverQuotaBanner from "./OverQuotaBanner";
import OverviewFiles from "./OverviewFiles";
import { useOverviewRefresh } from "./useOverviewRefresh";

const Home: React.FC = () => {
  useOverviewRefresh();
  return (
    <>
      <DashboardTitleWrapper mainText="Overview">
        <div className="px-3">
          {/* No plan card up here: the storage card immediately below and the
              top bar already carry the plan, the usage and Manage/Upgrade. Uploads, New folder and
              Capture are in the New menus beside and above this page. */}
          <PageHeader title="My Drive" showPlanCard={false} />
          <div className="mt-3">
            {/* Above the cards, not inside one: it is the only thing on the
                page worth interrupting for. Renders nothing for an account that has
                storage. */}
            <NoStoragePlanBanner className="mb-3.5" />
            <OverQuotaBanner className="mb-3.5" />

            {/* Two cards of one width and one height, over each other when
                there is no room for both. */}
            <div className="mb-3 grid w-full grid-cols-1 gap-3.5 @3xl:grid-cols-2">
              <StorageOverviewCard />
              <UploadSources />
            </div>

            {/* The card ends where the window does, with its rows scrolling
                inside it; the padding is for a window too short for that. */}
            <div id="files" className="pb-3">
              <OverviewFiles />
            </div>
          </div>
        </div>
      </DashboardTitleWrapper>
    </>
  );
};

export default Home;
