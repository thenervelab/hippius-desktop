"use client";

import { useState, type FC, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import { useSetDriveFunding } from "@/lib/hooks/api/useDriveSubscription";
import { drivePlanLabel, nextChargeDate, type DriveFunding, type DrivePlan, type DriveSubscription } from "@/lib/types/drive-plans";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";
import { userFacingErrorOr } from "@/lib/utils/errorUtils";

import { formatBillingDate } from "@/components/page-sections/billing/storagePlan";

export const SWITCH_FAILED = "Could not switch how your plan is paid. Try again.";

const NOTE = "flex gap-2 rounded-[10px] border border-drive-warning/40 bg-drive-warning/10 px-3 py-2.5 text-[13px] leading-[17px] text-drive-text";
const usd = (n: number) => `$${(Number.isFinite(n) ? Math.max(0, n) : 0).toFixed(2)}`;

const Row: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3 text-[13px] leading-[18px]">
    <span className="text-drive-text-stat">{label}</span>
    <span className="min-w-0 truncate text-right font-medium text-drive-text-menu">{children}</span>
  </div>
);

/**
 * Switch payment, from the plan's menu, either way round, as Drive web asks
 * it: card to balance ("Pay from Account Balance", with the balance and how
 * long it lasts) or balance to card ("Pay by card"). One write, the plan
 * carrying on unchanged; nothing is charged now. A move to card needs a card
 * saved at Stripe, and Rust says so (a `Validation` sentence) when there is
 * none, with Add card beside it.
 */
const DriveSwitchPaymentDialog: FC<{
  open: boolean;
  onClose: () => void;
  to: DriveFunding;
  plan: DrivePlan;
  subscription: DriveSubscription | undefined;
  /** The balance in dollars, null while unread. Display only. */
  credits: bigint | null;
  onTopUp: () => void;
  onAddCard: () => void;
  addingCard?: boolean;
  onSwitched: (to: DriveFunding) => void;
}> = ({ open, onClose, to, plan, subscription, credits, onTopUp, onAddCard, addingCard = false, onSwitched }) => {
  const setFunding = useSetDriveFunding();
  const [problem, setProblem] = useState<{ text: string; addCard: boolean } | null>(null);
  const toCard = to === "card";
  const name = drivePlanLabel(plan);
  const price = plan.price_credits_monthly;
  const renewsOn =
    formatBillingDate(subscription?.period_end) ??
    subscription?.card?.next_charge.date ??
    (nextChargeDate(subscription)?.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) || null);
  const dollars = credits === null ? null : Number(credits) / 1e18;
  const months = dollars !== null && price > 0 ? Math.floor(dollars / price + 1e-9) : 0;
  const shortBy = dollars !== null && price > dollars ? Math.ceil((price - dollars) * 100 - 1e-9) / 100 : 0;
  const busy = setFunding.isPending;
  const fromWhen = renewsOn ? `from ${renewsOn}` : "from its next renewal";
  const title = toCard ? "Pay by card" : "Pay from Account Balance";

  const close = () => {
    if (busy) return;
    setProblem(null);
    onClose();
  };
  const confirm = () => {
    setProblem(null);
    setFunding.mutate(to, {
      onSuccess: () => {
        onSwitched(to);
        onClose();
      },
      onError: (err) => {
        const kind = (err as unknown as { kind?: string }).kind;
        // A refusal Rust words for the user (no card saved) is said as is,
        // with the way to fix it when it is about the card.
        if (kind === "Validation" && err.message) setProblem({ text: err.message, addCard: toCard });
        else setProblem({ text: userFacingErrorOr(err, SWITCH_FAILED), addCard: false });
      },
    });
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={title}
      header="band"
      size="md"
      className="sm:max-w-[494px]"
      srDescription={toCard ? `${name} renews by card instead of your Account Balance.` : `${name} renews from your Account Balance instead of your card.`}
      footer={
        <>
          <Button type="button" variant="plain" size="xs" className="font-normal" onClick={close} disabled={busy}>
            {toCard ? "Keep Account Balance" : "Keep card"}
          </Button>
          <Button type="button" variant="primary" size="xs" className="font-normal" onClick={confirm} loading={busy} disabled={busy}>
            {busy ? "Switching…" : title}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[13px] leading-[17px] text-drive-text">
          {toCard
            ? `Your ${name} plan is paid from your Account Balance. Switch, and ${name} renews by card ${fromWhen} at ${usd(price)} a month. Nothing is charged now, you keep ${name} the whole time, and your balance stays in your account.`
            : `Your ${name} plan is paid by card through Stripe. Switch, and ${name} renews from your Account Balance ${fromWhen} at ${usd(price)} a month. Nothing is charged now, and you keep ${name} the whole time.`}
        </p>
        {toCard ? null : (
          <div className="flex flex-col gap-2 rounded-[10px] border border-drive-border bg-drive-method px-3 py-2.5">
            <Row label="Account Balance">{credits === null ? "…" : formatBalanceUsd(credits)}</Row>
            <Row label="Covers">{months >= 1 ? `About ${months} ${months === 1 ? "month" : "months"} of ${name}` : "Less than a month"}</Row>
          </div>
        )}
        {!toCard && shortBy > 0 ? (
          <div role="note" className={NOTE}>
            <AlertTriangle aria-hidden className="mt-px size-4 shrink-0 text-drive-warning" />
            <div className="flex min-w-0 flex-col items-start gap-1">
              <p>{`Your balance is ${usd(shortBy)} short of the next renewal. Top up before ${renewsOn ?? "it renews"} to keep ${name}.`}</p>
              <Button type="button" variant="link" size="mini" className="px-0" onClick={onTopUp} disabled={busy}>
                Top up
              </Button>
            </div>
          </div>
        ) : null}
        {problem ? (
          <div role="alert" className={NOTE}>
            <AlertTriangle aria-hidden className="mt-px size-4 shrink-0 text-drive-warning" />
            <div className="flex min-w-0 flex-col items-start gap-1">
              <p>{problem.text}</p>
              {problem.addCard ? (
                <Button type="button" variant="link" size="mini" className="px-0" onClick={onAddCard} loading={addingCard} disabled={busy || addingCard}>
                  Add card
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
};

export default DriveSwitchPaymentDialog;
