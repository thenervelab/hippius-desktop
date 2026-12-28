"use client";

import { useSetAtom } from "jotai";
import { RESET } from "jotai/utils";
import { ReactNode, useEffect } from "react";
import { dashboardPageHeaderAtom } from "./dashboardAtoms";
import type { PageInfo } from "./pageInfo";

const DashboardTitleWrapper: React.FC<{
  children: ReactNode;
  mainText: string;
  subText?: string;
  /**
   * The info icon beside the name (`PAGE_INFO`). Required, so a new page
   * cannot be the one without it; `null` only for a page behind a flag that
   * is off and still has a header of its own (VM, Referrals).
   */
  info: PageInfo | null;
}> = ({ children, mainText, subText, info }) => {
  const setTitle = useSetAtom(dashboardPageHeaderAtom);
  // By its words, not the object: one built during render would set the
  // title again on every render.
  const text = info?.text;
  const learnMoreUrl = info?.learnMoreUrl;
  useEffect(() => {
    setTitle({ mainText, subText, info: text ? { text, learnMoreUrl } : undefined });
    return () => {
      setTitle(RESET);
    };
  }, [setTitle, mainText, subText, text, learnMoreUrl]);
  return children;
};

export default DashboardTitleWrapper;
