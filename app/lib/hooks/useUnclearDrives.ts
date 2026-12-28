"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { unclearDriveLabels } from "@/app/lib/drive/unclearDrive";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { driveListQuery } from "@/app/lib/hooks/useDriveList";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";

/**
 * The drive names that name more than one drive (`unclearDriveLabels`). Uses
 * the drive list other pages keep fresh; never polls by itself.
 */
export function useUnclearDrives(): ReadonlySet<string> {
  const { polkadotAddress } = useWalletAuth();
  const statuses = useAtomValue(driveStatusesAtom);
  const { data } = useQuery({ ...driveListQuery(polkadotAddress), staleTime: 60_000 });
  return useMemo(() => {
    const synced = [...statuses].filter(([, drive]) => drive?.path).map(([label]) => label);
    return unclearDriveLabels(synced, data?.remote ?? []);
  }, [statuses, data]);
}
