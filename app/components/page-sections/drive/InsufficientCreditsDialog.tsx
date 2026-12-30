"use client";

import React from "react";
import { useAtom } from "jotai";
import { useRouter } from "next/navigation";

import {
  insufficientCreditsDialogOpenAtom,
  InsufficientCreditsReason,
} from "./atoms/query-atoms";
import { Button } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import { openLinkByKey } from "@/app/lib/utils/links";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { getUploadBlockReason } from "./uploadRoomState";
import { getUploadBlockDialogCopy } from "./uploadBlockCopy";

type DialogCopy = {
  title: string;
  description: string;
  primaryLabel: string;
  needsPlan: boolean;
};

const vmCopy: DialogCopy = {
  title: "Not enough balance for VM creation",
  description:
    "Creating a virtual machine needs at least $10 on your account balance. Top up before proceeding.",
  primaryLabel: "Subscribe",
  needsPlan: false,
};

/** Fallback when Overview has not settled but eligibility already refused. */
const genericUpgradeCopy: DialogCopy = {
  title: "Not enough storage",
  description:
    "Uploads are paused, your files stay available. Upgrade or free up space.",
  primaryLabel: "Upgrade",
  needsPlan: true,
};

function resolveCopy(
  reason: InsufficientCreditsReason,
  overviewSource: ReturnType<typeof useStorageOverview>["data"],
): DialogCopy {
  if (reason === "vm-creation") return vmCopy;

  const block = getUploadBlockReason(overviewSource);
  if (block) {
    const copy = getUploadBlockDialogCopy(block, overviewSource?.source, Boolean(overviewSource?.overDisplay));
    return { ...copy, needsPlan: true };
  }

  // Live eligibility refused without an Overview block (rare race). Prefer
  // over-quota wording: files stay, no 30-day deletion clock.
  return genericUpgradeCopy;
}

const InsufficientCreditsDialog: React.FC = () => {
  const [reason, setReason] = useAtom(insufficientCreditsDialogOpenAtom);
  const router = useRouter();
  const { data: overview } = useStorageOverview();

  if (!reason) return null;

  const { title, description, needsPlan, primaryLabel } = resolveCopy(
    reason,
    overview,
  );

  const handleClose = () => setReason(false);

  const handlePrimary = () => {
    setReason(false);
    if (needsPlan) {
      router.push(BILLING_ROUTE);
      return;
    }
    openLinkByKey("BILLING");
  };
  const handleOpenTopUp = () => {
    setReason(false);
    openLinkByKey("CREDITS");
  };

  return (
    <Dialog
      open={!!reason}
      onClose={handleClose}
      title={title}
      layer="gate"
      description={description}
      footer={
        <>
          {needsPlan ? (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={handleClose}
            >
              Not now
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={handleOpenTopUp}
            >
              Top up
            </Button>
          )}
          <Button
            type="button"
            variant="primary"
            size="xs"
            onClick={handlePrimary}
          >
            {needsPlan ? primaryLabel : "Subscribe"}
          </Button>
        </>
      }
    />
  );
};

export default InsufficientCreditsDialog;
