import { atomWithReset } from "jotai/utils";

import type { PageInfo } from "./pageInfo";

export const dashboardPageHeaderAtom = atomWithReset<{
  mainText: string;
  subText?: string;
  /** What the info icon beside the name says; none, no icon. */
  info?: PageInfo;
}>({
  mainText: "Welcome to Hippius Drive",
  subText: "Your distributed storage solution",
});
