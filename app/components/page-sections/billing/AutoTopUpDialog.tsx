"use client";

import { useMemo, useState, type FC, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import useSubscriptionData from "@/app/lib/hooks/useSubscriptionData";

import { formatBillingDate } from "./storagePlan";
import { autoTopUpFailed, reloadOptions, useStripePages, type ReloadOption } from "./useStripePages";

/** The monthly top up the account already has, as the dialog shows it. */
export interface HeldAutoTopUp {
  amount: number;
  interval: string;
  endsSoon: boolean;
  /** The card Stripe could not charge on the last renewal. */
  failed: boolean;
  /** The next charge, or the last day when it ends. */
  periodEnd: string | null;
}

export interface AutoTopUpPanelProps {
  options: ReloadOption[];
  held: HeldAutoTopUp | null;
  isLoading: boolean;
  isStarting: boolean;
  isOpeningPortal: boolean;
  error: string | null;
  onStart: (option: ReloadOption) => void;
  onManage: () => void;
  onClose: () => void;
}

const usd = (n: number) => `$${(Number.isFinite(n) ? Math.max(0, n) : 0).toFixed(2)}`;
const LABEL = "text-[13px] leading-[18px] text-drive-text-stat";
const NOTE = "text-[13px] leading-[17px] text-drive-text-stat";

const Summary: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="flex flex-col gap-2 rounded-[10px] border border-drive-border bg-drive-method px-3 py-2.5">
    {children}
  </div>
);

const Row: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3 text-[13px] leading-[18px]">
    <span className="text-drive-text-stat">{label}</span>
    <span className="min-w-0 truncate text-right text-drive-text-menu">{children}</span>
  </div>
);

/**
 * What the Auto top up dialog says and offers, as Drive web draws it. Off,
 * it offers the monthly amounts and starts one on Stripe. On, it says what
 * runs and when, offers the larger amounts, and sends a change of card or
 * turning it off to Stripe's billing page, which owns both.
 */
export const AutoTopUpPanel: FC<AutoTopUpPanelProps> = ({
  options,
  held,
  isLoading,
  isStarting,
  isOpeningPortal,
  error,
  onStart,
  onManage,
  onClose,
}) => {
  const [pickedId, setPickedId] = useState<string | null>(null);
  // Held, only the amounts above it: a smaller one is changed on Stripe.
  const offered = useMemo(() => {
    if (!held) return options;
    if (held.endsSoon) return [];
    return options.filter((option) => option.amountUsd > held.amount);
  }, [options, held]);
  const picked = held
    ? (offered.find((option) => option.id === pickedId) ?? null)
    : (offered.find((option) => option.id === pickedId) ?? offered[0] ?? null);
  const busy = isStarting || isOpeningPortal;

  const amounts = isLoading ? (
    <div className="flex gap-1" aria-hidden>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-[30px] w-[52px] animate-pulse rounded-md bg-drive-skeleton motion-reduce:animate-none" />
      ))}
    </div>
  ) : offered.length > 0 ? (
    <SegmentedControl
      ariaLabel={held ? "New monthly amount" : "Monthly amount"}
      options={offered.map((option) => ({ value: option.id, label: `$${option.amountUsd}` }))}
      value={picked?.id ?? null}
      onChange={setPickedId}
      fitLabels
    />
  ) : null;

  const status = held ? (held.failed ? "Card failed" : held.endsSoon ? `Ends ${held.periodEnd ?? "this period"}` : "On") : null;

  return (
    <div className="flex flex-col gap-3 text-drive-text" aria-busy={isLoading || undefined}>
      {held ? (
        <Summary>
          <Row label="Each month">
            <span className="font-semibold tabular-nums">{usd(held.amount)}</span>
          </Row>
          <Row label="Status">
            <span className={held.failed ? "text-drive-danger" : undefined}>{status}</span>
          </Row>
          {held.periodEnd && !held.endsSoon ? <Row label="Next top up">{held.periodEnd}</Row> : null}
        </Summary>
      ) : null}

      {held?.failed ? (
        <p className={NOTE}>The last charge did not go through. Update the card on Stripe to keep it running.</p>
      ) : null}

      {amounts ? (
        <div className="flex flex-col gap-1.5">
          <p className={LABEL}>{held ? "Raise it to" : "Add this much every month"}</p>
          {amounts}
        </div>
      ) : !held ? (
        <p className={NOTE}>Auto top up is not available right now. You can still top up any amount once.</p>
      ) : null}

      {!held && picked ? (
        <Summary>
          <Row label="Each top up">
            <span className="font-semibold tabular-nums">{usd(picked.amountUsd)}</span>
          </Row>
          <Row label="How often">Every {picked.interval || "month"}</Row>
        </Summary>
      ) : null}

      <p className={NOTE}>
        {held
          ? "Change the card or turn it off on Stripe, in your browser."
          : "Charges run on Stripe, every month until you turn it off. You add the card there, in your browser."}
      </p>

      {error ? (
        <p role="alert" className="text-[13px] leading-[17px] text-drive-danger">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {held ? (
          <Button
            type="button"
            variant="link"
            size="xs"
            className="mr-auto px-0 font-normal"
            onClick={onManage}
            disabled={busy}
            loading={isOpeningPortal}
          >
            {isOpeningPortal ? "Opening Stripe…" : held.failed ? "Update card" : "Manage on Stripe"}
            {isOpeningPortal ? null : <ExternalLink aria-hidden className="ml-1 size-3.5" />}
          </Button>
        ) : null}
        <Button type="button" variant="plain" size="xs" className="font-normal" onClick={onClose}>
          {held && !picked ? "Close" : "Cancel"}
        </Button>
        {held && offered.length === 0 && !isLoading ? null : (
          <Button
            type="button"
            variant="primary"
            size="xs"
            className="font-normal"
            disabled={isLoading || !picked || busy}
            loading={isStarting}
            onClick={() => picked && onStart(picked)}
          >
            {isStarting ? "Opening Stripe…" : held ? "Save" : "Turn on"}
          </Button>
        )}
      </div>
    </div>
  );
};

/** The monthly top up the account holds, from Rust's `get_subscription_data`. */
export function useHeldAutoTopUp() {
  const data = useSubscriptionData();
  const record = data.activeSubscription?.has_subscription ? data.activeSubscription.subscription : null;
  const held: HeldAutoTopUp | null = record
    ? {
        amount: Number(record.amount) || 0,
        interval: record.interval || "month",
        endsSoon: Boolean(record.cancel_at_period_end),
        failed: autoTopUpFailed(record.status),
        periodEnd: formatBillingDate(record.current_period_end),
      }
    : null;
  return { ...data, held };
}

/**
 * The panel with its reads, used by the Auto top up dialog and by the
 * Monthly side of the Top up dialog's Card tab.
 */
export const AutoTopUpBody: FC<{ onClose: () => void }> = ({ onClose }) => {
  const { subscriptionPlans, isLoadingPlans, isLoadingActive, held } = useHeldAutoTopUp();
  const stripe = useStripePages();
  const options = useMemo(() => reloadOptions(subscriptionPlans), [subscriptionPlans]);
  const close = () => {
    stripe.clearError();
    onClose();
  };
  return (
    <AutoTopUpPanel
      options={options}
      held={held}
      // Both reads: until the held one lands there is no telling a first
      // top up from a change.
      isLoading={isLoadingPlans || isLoadingActive}
      isStarting={stripe.isStarting}
      isOpeningPortal={stripe.isOpeningPortal}
      error={stripe.error}
      onStart={(option) => void stripe.start(option).then((ok) => ok && close())}
      onManage={() => void stripe.manage().then((ok) => ok && close())}
      onClose={close}
    />
  );
};

/**
 * Auto top up: a card charge every month that adds to the Account Balance,
 * in its own dialog so it never reads as the one-off Top up. Opened from the
 * balance card's switch. A checkout or billing page opened from here closes
 * the dialog; the balance card reads again when the window comes back.
 */
const AutoTopUpDialog: FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => (
  <Dialog open={open} onClose={onClose} title="Auto top up" header="band" size="panel" className="sm:max-w-[496px]">
    <AutoTopUpBody onClose={onClose} />
  </Dialog>
);

export default AutoTopUpDialog;
