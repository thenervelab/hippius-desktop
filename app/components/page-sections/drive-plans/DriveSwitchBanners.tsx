"use client";

import type { FC } from "react";

import { Button } from "@/components/ui/button";
import Banner from "@/components/ui/Banner";
import type { DrivePaymentSwitchStage } from "@/lib/hooks/api/useDrivePaymentSwitch";
import type { DriveFunding, DriveSubscription } from "@/lib/types/drive-plans";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";

import { formatBillingDate, formatUsd } from "@/components/page-sections/billing/storagePlan";

export type SwitchStepStage = Extract<DrivePaymentSwitchStage, { kind: "waiting" | "ending" | "ended" }>;

/**
 * Step 2 of 2, above the plans, as Figma's blue banners (14778:198536 for
 * Account Balance, 14778:201693 for card), in the three states a switch can
 * be in between the steps. Rust says which (`get_drive_payment_switch`):
 *
 * - waiting: the old plan runs until its period's end. The API holds one
 *   plan at a time, so Subscribe waits for that date and Undo resumes the
 *   plan as it was.
 * - ending: a chain cancel not confirmed yet.
 * - ended: the old plan has ended, so the account is on Free (or has no
 *   plan without the free tier). Subscribe is open; Not now forgets it.
 *
 * Drive web draws the same banner (`DriveSwitchStepBanner.tsx`) in the same words.
 */
export const DriveSwitchStepBanner: FC<{
  stage: SwitchStepStage;
  to: DriveFunding;
  planName: string;
  freeTierEntitled: boolean;
  onSubscribe: () => void;
  subscribing?: boolean;
  onUndo?: () => void;
  undoing?: boolean;
  onDismiss: () => void;
}> = ({ stage, to, planName, freeTierEntitled, onSubscribe, subscribing = false, onUndo, undoing = false, onDismiss }) => {
  const toCard = to === "card";
  const title = toCard ? "Step 2 of 2: subscribe with a card" : "Step 2 of 2: subscribe with Account Balance";
  const subscribeLabel = toCard ? "Subscribe with Card" : "Subscribe with Account Balance";
  const withWhat = toCard ? "a card" : "Account Balance";
  const from = toCard ? "Account Balance" : "card";

  if (stage.kind === "ended") {
    const after = freeTierEntitled ? "you're on Free now" : "this account has no storage plan now";
    return (
      <Banner
        tone="info"
        title={title}
        aria-label={title}
        actions={
          <>
            <Button type="button" variant="primary" size="xs" className="font-normal" onClick={onSubscribe} loading={subscribing} disabled={subscribing}>
              {subscribeLabel}
            </Button>
            <Button type="button" variant="ghost" size="xs" className="font-normal" onClick={onDismiss} disabled={subscribing}>
              Not now
            </Button>
          </>
        }
      >
        {`Your ${planName} plan has ended and ${after}. Subscribe with ${withWhat} to get ${planName} back.`}
      </Banner>
    );
  }

  if (stage.kind === "ending") {
    return (
      <Banner
        tone="info"
        title={title}
        aria-label={title}
        actions={
          <Button type="button" variant="primary" size="xs" className="font-normal" disabled aria-label={`${subscribeLabel}, available once ${planName} ends`}>
            Available once it ends
          </Button>
        }
      >
        {`Your ${from} subscription is being cancelled. ${planName} ends as soon as the cancel confirms, then you can subscribe with ${withWhat}.`}
      </Banner>
    );
  }

  const endsOn = formatBillingDate(stage.endsAt);
  const until = endsOn ? `until ${endsOn}` : "until the end of this period";
  const when = stage.due ? "shortly" : endsOn ? `on ${endsOn}` : "when it ends";
  return (
    <Banner
      tone="info"
      title={title}
      aria-label={title}
      actions={
        <>
          <Button type="button" variant="primary" size="xs" className="font-normal" disabled aria-label={`${subscribeLabel}, available ${when}`}>
            {`Available ${when}`}
          </Button>
          {onUndo ? (
            <Button type="button" variant="ghost" size="xs" className="font-normal" onClick={onUndo} loading={undoing} disabled={undoing}>
              {toCard ? "Undo, keep paying from balance" : "Undo, keep paying by card"}
            </Button>
          ) : null}
        </>
      }
    >
      {stage.due
        ? `Your ${from} subscription is cancelled. ${planName} is ending now. Subscribe with ${withWhat} opens as soon as it has ended.`
        : `Your ${from} subscription is cancelled. ${planName} stays active ${until}. ${endsOn ? `On ${endsOn}` : "When it ends"} you can subscribe with ${withWhat}.`}
    </Banner>
  );
};

/** "Visa •••• 4417", from the card the subscription names. */
function cardLabel(sub: DriveSubscription | undefined): string | null {
  const saved = sub?.funding === "card" ? sub.card?.saved : null;
  if (!saved?.last4) return null;
  const brand = saved.brand ? saved.brand.charAt(0).toUpperCase() + saved.brand.slice(1) : "Card";
  return `${brand} •••• ${saved.last4}`;
}

/**
 * Step 2 done, in green, as Figma's 14778:200433 and 14778:202297 (with
 * "You now pay by card", not the frame's "You now paying by card"). A card
 * plan's renewal is charged to the card in full and the balance is left
 * alone; the balance pays only when there is no card to charge
 * (`covered_by_balance`), and the line says which. Auto top up is offered
 * for the balance only: a card renewal does not draw on it.
 */
export const DrivePaymentSwitchedBanner: FC<{
  funding: DriveFunding;
  planName: string;
  price: number;
  subscription: DriveSubscription | undefined;
  /** The balance in planck, null while unread. */
  credits: bigint | null;
  onAutoTopUp?: () => void;
}> = ({ funding, planName, price, subscription, credits, onAutoTopUp }) => {
  const renewsOn = formatBillingDate(subscription?.period_end);
  const when = renewsOn ? `on ${renewsOn}` : "at its next renewal";
  const amount = formatUsd(price);
  if (funding === "card") {
    const title = "You now pay by card";
    const kept = credits !== null && credits > 0n ? ` Your Account Balance of ${formatBalanceUsd(credits)} is still there.` : "";
    const line = subscription?.card?.next_charge?.covered_by_balance
      ? `${planName} renews ${when} for ${amount} from your Account Balance, as no card can be charged yet.`
      : `${planName} renews ${when} for ${amount} on ${cardLabel(subscription) ?? "your card"}.${kept}`;
    return (
      <Banner tone="success" title={title} aria-label={title}>
        {line}
      </Banner>
    );
  }
  const title = "You now pay from Account Balance";
  return (
    <Banner
      tone="success"
      title={title}
      aria-label={title}
      actions={
        onAutoTopUp ? (
          <Button type="button" variant="plain" size="xs" className="font-normal" onClick={onAutoTopUp}>
            Set up auto top up
          </Button>
        ) : undefined
      }
    >
      {`${planName} renews ${when} for ${amount} from your balance. Turn on auto top up so a low balance never stops a renewal.`}
    </Banner>
  );
};
