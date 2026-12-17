import { atom } from "jotai";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/**
 * The file or folder whose details are open; `null` means none. One dialog
 * (`FileDetailsDialog`) serves every table, card and menu.
 *
 * The copy kept here may go stale (a hash arrives after it opens).
 * DriveContent puts the latest one from `filteredData` in its place.
 */
export const fileDetailsPanelAtom = atom<FormattedUserFile | null>(null);
