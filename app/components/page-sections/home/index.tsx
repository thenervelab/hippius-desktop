import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import PageHeader from "./PageHeader";
import StorageOverviewCard from "./storage-overview";
import UploadSources from "./UploadSources";
import NoStoragePlanBanner from "./NoStoragePlanBanner";
import OverQuotaBanner from "./OverQuotaBanner";
import OverviewFiles from "./OverviewFiles";

const Home: React.FC = () => {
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
            <NoStoragePlanBanner className="mb-3" />
            <OverQuotaBanner className="mb-3" />

            {/* Two cards of one width and one height, over each other when
                there is no room for both. */}
            <div className="mb-3 grid w-full grid-cols-1 gap-3.5 @4xl:grid-cols-2">
              <StorageOverviewCard />
              <UploadSources />
            </div>

            {/* `pb-10` mirrors the drive page's bottom gap: the files panel
                is the last block in the page scroll, so without it the panel
                sits flush against the bottom edge when fully scrolled. */}
            <div id="files" className="pb-10">
              <OverviewFiles />
            </div>
          </div>
        </div>
      </DashboardTitleWrapper>
    </>
  );
};

export default Home;
