"use client";

import type { FC } from "react";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import { CoinsIcon } from "@/components/ui/icons";
import {
  formatPlanPrice,
  formatPlanStorage,
  type DrivePlan,
} from "@/lib/types/drive-plans";

import type { DrivePlanAction } from "./DrivePlanCard";
import PaymentMethodChoice, { type PaymentRail } from "./PaymentMethodChoice";

/**
 * Confirm a subscribe, upgrade or downgrade. Only a subscribe carries the
 * payment chooser; a plan change is a chain write on the existing
 * subscription and stays on the balance.
 */
const DriveSubscribeDialog: FC<{
  open: boolean;
  plan: DrivePlan | null;
  action: DrivePlanAction | null;
  rail: PaymentRail;
  onRailChange: (rail: PaymentRail) => void;
  credits: number | null;
  creditsShort: boolean;
  isWriting: boolean;
  onConfirm: () => void;
  onClose: () => void;
}> = ({
  open,
  plan,
  action,
  rail,
  onRailChange,
  credits,
  creditsShort,
  isWriting,
  onConfirm,
  onClose,
}) => {
  if (!plan || !action) return null;
  const isSubscribe = action === "subscribe";
  const creditsCannotPay = isSubscribe && rail === "credits" && creditsShort;
  const lead =
    action === "downgrade"
      ? "You're about to move down to"
      : action === "upgrade"
        ? "You're about to move up to"
        : "You're about to subscribe to";

  return (
    <Dialog
      open={open}
      onClose={() => !isWriting && onClose()}
      onEscapeKeyDown={(event) => {
        if (isWriting) event.preventDefault();
      }}
      header="center"
      icon={<CoinsIcon />}
      eyebrow={lead}
      title={
        <>
          {plan.name} Plan at {formatPlanPrice(plan)}
          <span className="text-drive-text-muted">/mo</span>
        </>
      }
      size="lg"
      footer={
        <>
          <Button
            variant="plain"
            size="compact"
            onClick={onClose}
            disabled={isWriting}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="compact"
            onClick={onConfirm}
            // Account Balance stays selectable when it cannot cover the
            // plan, so the user sees the shortfall and the Top up link. What
            // it cannot do is pay, so the button waits until they top up or
            // switch to card.
            disabled={isWriting || creditsCannotPay}
          >
            {isWriting ? "Working…" : isSubscribe ? "Make Payment" : "Confirm"}
          </Button>
        </>
      }
    >
      {isSubscribe ? (
        <PaymentMethodChoice
          value={rail}
          creditsBalance={credits}
          creditsShort={creditsShort}
          onChange={onRailChange}
        />
      ) : (
        <p className="text-center text-body-03 text-drive-text-muted">
          {formatPlanPrice(plan)} for the first month, and the plan gives you{" "}
          {formatPlanStorage(plan.storage_bytes)} of storage.
          {action === "downgrade"
            ? " A downgrade is refused if you are already storing more than the smaller plan holds."
            : ""}
        </p>
      )}
    </Dialog>
  );
};

export default DriveSubscribeDialog;
