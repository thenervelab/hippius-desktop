"use client";

import { FC, useEffect } from "react";
import { useAtomValue, useSetAtom } from "jotai";

import { Drive } from "@/components/page-sections";
import PageHeader from "@/components/ui/page-header";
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

  // The header stands over the list of folders only: inside a drive the
  // trail is the title.
  //
  // This cannot be read off the URL. Opening a synced drive from the folder
  // list is a state change inside DriveContainer, not a navigation, so
  // `/files` stays `/files` all the way into a drive. DriveContainer
  // publishes the answer instead.
  const atFolderList = useAtomValue(driveAtFolderListAtom);
  // The URL check stays as well, for the one case the atom cannot answer in
  // time: a link opened straight into a subfolder paints once before
  // DriveContainer's effect runs, and the atom still holds its initial true.
  const { getParam } = useUrlParams();
  const insideFolder = isNestedFolderView({
    folderName: getParam("folderName"),
    subFolderPath: getParam("subFolderPath"),
  });
  const showHeader = atFolderList && !insideFolder;
  useEffect(() => {
    return () => setFileDetails(null);
  }, [setFileDetails]);
  return (
    <>
      {showHeader ? (
        // No plan here: the top bar's chip and the sidebar's card carry it.
        <PageHeader
          hideStats
          title="Your Files"
          className="!shadow-none"
          subtitle="All uploaded files are private and securely encrypted."
        />
      ) : null}
      <Drive />
    </>
  );
};

export default FilesPage;
