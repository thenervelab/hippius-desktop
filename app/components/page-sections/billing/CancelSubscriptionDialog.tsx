"use client";

import { FC, useState } from "react";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { DRIVE_BILLING_URL } from "@/app/lib/driveOrigin";
import { userFacingErrorOr } from "@/lib/utils/errorUtils";

export interface Plan {
  name: string;
  description?: string;
  credits_per_billing: number | string;
  interval: string;
  [key: string]: unknown;
}

interface CancelSubscriptionDialogProps {
  plans?: Plan[];
  onDialogOpenChange?: (open: boolean) => void;
  open?: boolean;
}

const CancelSubscriptionDialog: FC<CancelSubscriptionDialogProps> = ({
  onDialogOpenChange,
  open = false,
}) => {
  const [isCancelling, setIsCancelling] = useState(false);
  const { polkadotAddress } = useWalletAuth();

  const handleClose = () => {
    onDialogOpenChange?.(false);
  };

  const handleCancelSubscription = async () => {
    try {
      setIsCancelling(true);

      if (!polkadotAddress) {
        toast.error("Wallet address not available");
        return;
      }

      const data = await invoke<{ portal_url?: string }>(
        "get_customer_portal_url",
        {
          accountId: polkadotAddress,
          // The Stripe portal comes back to Drive's Billing page.
          returnUrl: DRIVE_BILLING_URL,
        },
      );

      if (data.portal_url) {
        handleClose();
        await openUrl(data.portal_url);
      } else {
        throw new Error("No portal URL returned");
      }
    } catch (error) {
      console.error("Error getting customer portal:", error);
      // A refused portal link carries Rust's own sentence saying why
      // (`UntrustedPaymentLink`); anything else keeps the generic one.
      toast.error(
        userFacingErrorOr(
          error,
          "Failed to open subscription management portal",
        ),
      );
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Cancel Subscription?"
      layer="gate"
      description="You'll be redirected to the Stripe customer portal where you can manage or cancel your subscription. Are you sure you want to proceed?"
      footer={
        <>
          <Button
            type="button"
            variant="primary"
            size="compact"
            onClick={handleClose}
            disabled={isCancelling}
          >
            Keep subscription
          </Button>
          <Button
            type="button"
            variant="destructiveSolid"
            size="compact"
            onClick={handleCancelSubscription}
            loading={isCancelling}
          >
            Yes, Cancel
          </Button>
        </>
      }
    />
  );
};

export default CancelSubscriptionDialog;
