import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { FILE_TYPE_SUMMARY_QUERY_KEY, SOURCE_SUMMARY_QUERY_KEY } from "@/app/lib/hooks/api/useDriveSummaries";
import { STORAGE_OVERVIEW_QUERY_KEY } from "@/app/lib/hooks/api/useStorageOverview";
import { RECENT_FILES_QUERY_KEY } from "@/app/lib/hooks/useRecentFiles";
import { useRefreshShortcut } from "@/app/lib/hooks/useRefreshShortcut";

/** What the Overview shows: its files, the storage used and the upload sources. */
const SHOWN = [
  RECENT_FILES_QUERY_KEY,
  DRIVE_STORAGE_STATS_QUERY_KEY,
  STORAGE_OVERVIEW_QUERY_KEY,
  FILE_TYPE_SUMMARY_QUERY_KEY,
  SOURCE_SUMMARY_QUERY_KEY,
];

/** Cmd or Ctrl and R reads everything on the Overview again, as it does a folder. */
export function useOverviewRefresh(): void {
  const queryClient = useQueryClient();
  useRefreshShortcut(
    useCallback(() => {
      for (const key of SHOWN) void queryClient.invalidateQueries({ queryKey: [key] });
    }, [queryClient]),
  );
}
