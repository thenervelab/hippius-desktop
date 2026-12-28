import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";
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
      <DashboardTitleWrapper mainText="Overview" info={PAGE_INFO.overview}>
        <div className="px-3">
          {/* No title or subtitle of its own: the top bar names the page, as
              on every other page. The plan, the usage and Manage/Upgrade are
              in the storage card below; uploads, New folder and Capture are
              in the New menus. */}
          <h1 className="sr-only">Overview</h1>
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
      </DashboardTitleWrapper>
    </>
  );
};

export default Home;
