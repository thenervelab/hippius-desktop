"use client";

import { Drive } from "@/components/page-sections";
import { FC, useEffect } from "react";
import PageTop from "@/components/ui/page-top";
import PlanSummaryCard from "@/components/ui/plan-chip/PlanSummaryCard";
import { useAtomValue, useSetAtom } from "jotai";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { isNestedFolderView } from "@/lib/utils/filesViewMode";

import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { driveAtFolderListAtom } from "@/app/lib/global-atoms/driveViewAtoms";

const FilesPage: FC = () => {
  // The inline FileDetailsPanel is mounted at the layout level
  // (ResponsiveContent) so it stays pinned to the available screen height
  // instead of scrolling with the page. We just need to clear the panel
  // atom on unmount so a selection from this page doesn't bleed into other
  // routes if the user navigates away with the panel still open.
  const setFileDetails = useSetAtom(fileDetailsPanelAtom);

  // The plan card belongs to the drive as a whole, so it is drawn on the one
  // view that is about the drive as a whole: the list of folders. Inside a
  // drive it repeats an account-wide fact over a view scoped to one folder,
  // next to a breadcrumb that is the thing actually worth reading up there.
  //
  // This cannot be read off the URL. Opening a synced drive from the folder
  // list is a state change inside DriveContainer, not a navigation, so
  // `/files` stays `/files` all the way into a drive; a URL-only check said
  // "folder list" while a drive's contents were on screen, which is how the
  // card survived one level in. DriveContainer publishes the answer instead.
  const atFolderList = useAtomValue(driveAtFolderListAtom);
  // The URL check stays as well, for the one case the atom cannot answer in
  // time: a link opened straight into a subfolder paints once before
  // DriveContainer's effect runs, and the atom still holds its initial true.
  const { getParam } = useUrlParams();
  const insideFolder = isNestedFolderView({
    folderName: getParam("folderName"),
    subFolderPath: getParam("subFolderPath"),
  });
  const showPlanCard = atFolderList && !insideFolder;
  useEffect(() => {
    return () => setFileDetails(null);
  }, [setFileDetails]);
  return (
    <>
      {/* The top bar names the page ("My Drive", set by <Drive />). */}
      <PageTop
        title="My Drive"
        actions={
          // The shared plan card, rather than the standing plans button that
          // used to sit here: an account already on a plan was being sold
          // one, and neither the plan nor how full it is was stated anywhere
          // on this page.
          //
          // It goes in `actions`, which renders at every width and in the
          // cards view.
          //
          // Only on the folder list: see `showPlanCard`.
          // Capture is not here: on the folder list it leads the folders'
          // own toolbar (DriveOnboarding), inside a drive that drive's.
          showPlanCard ? <PlanSummaryCard /> : null
        }
      />
      <Drive />
    </>
  );
};

export default FilesPage;
