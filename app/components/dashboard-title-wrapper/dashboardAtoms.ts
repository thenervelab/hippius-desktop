import { atomWithReset } from "jotai/utils";

import type { PageInfo } from "./pageInfo";

export const dashboardPageHeaderAtom = atomWithReset<{
  mainText: string;
  subText?: string;
  /** What the info icon beside the name says; none, no icon. */
  info?: PageInfo;
}>({
  // Empty until the page names itself: a default name would show on any
  // page for a moment, or for good on one that forgot to set its own.
  mainText: "",
});
