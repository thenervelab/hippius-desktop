"use client";

import React from "react";
import DashboardTitleWrapper from "@/app/components/dashboard-title-wrapper";
import { PAGE_INFO } from "@/app/components/dashboard-title-wrapper/pageInfo";
import DriveContainer from "./DriveContainer";

export default function Drive() {
  return (
    <>
      <DashboardTitleWrapper mainText="My Drive" info={PAGE_INFO.myDrive}>
        <DriveContainer />
      </DashboardTitleWrapper>
    </>
  );
}
