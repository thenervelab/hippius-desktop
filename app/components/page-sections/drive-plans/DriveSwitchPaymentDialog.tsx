"use client";

import { useEffect, useState, type FC, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import { useStartDrivePaymentSwitch } from "@/lib/hooks/api/useDrivePaymentSwitch";
import { drivePlanLabel, type DriveFunding, type DrivePlan, type DriveSubscription } from "@/lib/types/drive-plans";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";
import { userFacingErrorOr } from "@/lib/utils/errorUtils";
import { cn } from "@/lib/utils";

import { formatBillingDate, formatUsd } from "@/components/page-sections/billing/storagePlan";
import { isBackendBilled } from "./planActions";

export const CANCEL_FAILED = "Could not cancel the subscription. Nothing changed.";

const NOTE = "flex gap-2 rounded-[10px] border border-drive-warning/40 bg-drive-warning/10 px-3 py-2.5 text-[13px] leading-[17px] text-drive-text";

const Row: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3 text-[13px] leading-[18px]">
    <span className="text-drive-text-stat">{label}</span>
    <span className="min-w-0 truncate text-right font-medium text-drive-text-menu">{children}</span>
  </div>
);

interface Step {
  title: string;
  text: string;
}

/** Figma's numbered steps: the first marker filled, the rest outlined. */
const Steps: FC<{ steps: Step[] }> = ({ steps }) => (
  <ol className="flex flex-col gap-3">
    {steps.map((step, i) => (
      <li key={step.title} className="flex gap-2.5">
        <span
          aria-hidden
          className={cn(
            "mt-px flex size-[22px] shrink-0 items-center justify-center rounded-full border font-mono text-[11px] font-medium",
            i === 0 ? "border-drive-accent bg-drive-accent text-drive-on-accent" : "border-drive-border bg-drive-surface text-drive-text-stat",
          )}
        >
          {i + 1}
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-[13.5px] font-medium leading-[18px] text-drive-text-menu">{step.title}</p>
          <p className="text-[12.5px] leading-[1.4] text-drive-text-stat">{step.text}</p>
        </div>
      </li>
    ))}
  </ol>
);

/** "Visa •••• 4417", from the card the subscription names. */
function cardLabel(sub: DriveSubscription | undefined): string | null {
  const saved = sub?.funding === "card" ? sub.card?.saved : null;
  if (!saved?.last4) return null;
  const brand = saved.brand ? saved.brand.charAt(0).toUpperCase() + saved.brand.slice(1) : "Card";
  return `${brand} •••• ${saved.last4}`;
}

/**
 * Switch payment, step 1 of 2, from the held plan's menu, as Drive web and
 * Figma draw it: "Pay from Account Balance" (14778:197874) for a plan paid
 * by card, "Pay by card" (14778:201038) for one paid from the balance.
 *
 * A plan cannot change how it is paid in place: Rust
 * (`start_drive_payment_switch`) cancels the plan held and keeps the switch,
 * and the page's Step 2 banner subscribes again the other way once the
 * plan has ended. A backend-billed plan runs to its period's end; a
 * chain-billed one ends at once and the days left are lost, which the
 * dialog says before anything is sent. Keep card / Keep Account Balance or
 * the close button change nothing.
 */
const DriveSwitchPaymentDialog: FC<{
  open: boolean;
  onClose: () => void;
  /** The method step 2 subscribes with. */
  to: DriveFunding;
  plan: DrivePlan;
  subscription: DriveSubscription | undefined;
  /** The balance in planck, null while unread. Display only. */
  credits: bigint | null;
  /** Step 1 was accepted. */
  onStarted: () => void;
}> = ({ open, onClose, to, plan, subscription, credits, onStarted }) => {
  const start = useStartDrivePaymentSwitch();
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!open) setProblem(null);
  }, [open]);

  const toCard = to === "card";
  const name = drivePlanLabel(plan);
  const price = plan.price_credits_monthly;
  const endsLater = isBackendBilled(subscription);
  const endsOn = endsLater ? formatBillingDate(subscription?.period_end) : null;
  const untilEnd = endsOn ? `until ${endsOn}` : "until the end of this period";
  const onEnd = endsOn ? `On ${endsOn}` : "When it ends";
  const dollars = credits === null ? null : Number(credits) / 1e18;
  const months = dollars !== null && price > 0 ? Math.floor(dollars / price + 1e-9) : 0;
  const shortBy = !toCard && dollars !== null && price > dollars ? Math.ceil((price - dollars) * 100 - 1e-9) / 100 : 0;
  const card = cardLabel(subscription);
  const balance = credits === null ? null : formatBalanceUsd(credits);
  const busy = start.isPending;

  const close = () => {
    if (!busy) onClose();
  };
  const confirm = () => {
    if (busy) return;
    setProblem(null);
    start.mutate(to, {
      onSuccess: () => {
        onStarted();
        onClose();
      },
      // Rust words its refusals for the user as `Validation` (already paid
      // that way, set to end, a switch under way); anything else is our
      // own sentence, never the raw API error.
      onError: (err) => {
        const e = err as unknown as { kind?: string; message?: string };
        setProblem(e.kind === "Validation" && e.message ? e.message : userFacingErrorOr(err, CANCEL_FAILED));
      },
    });
  };

  const title = toCard ? "Pay by card" : "Pay from Account Balance";
  const body = toCard
    ? `Your ${name} plan is paid from Account Balance. To pay by card, you cancel the Account Balance subscription first, then subscribe again with a card on Stripe once it ends.`
    : `Your ${name} plan is paid by card through Stripe. To pay from Account Balance, you cancel the card subscription first, then subscribe again with Account Balance once it ends.`;
  const when = endsLater ? `${onEnd}, from the banner on this page.` : "Straight after, from the banner on this page.";
  const steps: Step[] = [
    {
      title: toCard ? "Cancel the Account Balance subscription" : "Cancel the card subscription",
      text: endsLater
        ? `${toCard ? "Nothing more is taken from your balance." : "No more card charges."} ${name} stays active ${untilEnd}.`
        : `${name} ends as soon as the cancel confirms. The days left in this period are lost.`,
    },
    {
      title: toCard ? "Subscribe with a card" : "Subscribe with Account Balance",
      text: toCard ? `${when} You finish on Stripe, ${formatUsd(price)} a month.` : `${when} ${formatUsd(price)} a month.`,
    },
    {
      title: "That's it",
      text: toCard
        ? `The card pays each renewal. Your ${balance ? `${balance} ` : ""}balance stays for top-ups and other products, and pays a renewal only if the card can't be charged.`
        : `${name} renews from your balance each month.`,
    },
  ];

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      header="band"
      size="md"
      className="sm:max-w-[496px]"
      srDescription={body}
      footer={
        <>
          <Button type="button" variant="plain" size="xs" className="font-normal" onClick={close} disabled={busy}>
            {toCard ? "Keep Account Balance" : "Keep card"}
          </Button>
          <Button type="button" variant="primary" size="xs" className="font-normal" onClick={confirm} loading={busy} disabled={busy}>
            {busy ? "Cancelling…" : toCard ? "Cancel Account Balance subscription" : "Cancel card subscription (Stripe)"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[13px] leading-[17px] text-drive-text">{body}</p>
        <Steps steps={steps} />
        <div className="flex flex-col gap-2 rounded-[10px] border border-drive-border bg-drive-method px-3 py-2.5">
          <Row label="Paying now">{toCard ? "Account Balance" : card ? `Card · Stripe · ${card}` : "Card · Stripe · renews monthly"}</Row>
          <Row label="Account Balance">{balance ?? "…"}</Row>
          {toCard ? null : (
            <Row label="Covers">{months >= 1 ? `About ${months} ${months === 1 ? "month" : "months"} of ${name}` : "Less than a month"}</Row>
          )}
        </div>
        <p className="text-[13px] leading-[17px] text-drive-text-stat">
          {endsLater
            ? `${name} stays active ${untilEnd} and does not carry over. ${onEnd} you can subscribe again with ${toCard ? "a card" : "Account Balance"}.`
            : `On this plan a cancel ends ${name} now, not at the end of the period, and the days left are lost. You can then subscribe again with ${toCard ? "a card" : "Account Balance"} straight away.`}
        </p>
        {shortBy > 0 ? (
          <div role="note" className={NOTE}>
            <AlertTriangle aria-hidden className="mt-px size-4 shrink-0 text-drive-warning" />
            <p>{`Your balance is ${formatUsd(shortBy)} short of ${name}. Top up before you subscribe with it in step 2.`}</p>
          </div>
        ) : null}
        {problem ? (
          <div role="alert" className={NOTE}>
            <AlertTriangle aria-hidden className="mt-px size-4 shrink-0 text-drive-warning" />
            <p>{problem}</p>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
};

export default DriveSwitchPaymentDialog;
