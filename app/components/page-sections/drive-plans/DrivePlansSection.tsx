"use client";

import { useEffect, useMemo, useRef, useState, type FC, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  PLANS_SECTION_ID,
  STORAGE_PLAN_HEADING,
} from "@/components/page-sections/billing/storagePlan";
import useDrivePlans from "@/lib/hooks/api/useDrivePlans";
import {
  useCancelDriveSubscription,
  useChangeDrivePlan,
  useDriveCheckoutIntent,
  useDriveSubscription,
  useStartDriveCardCheckout,
  useSubscribeDrivePlan,
} from "@/lib/hooks/api/useDriveSubscription";
import { useUserCredits } from "@/lib/hooks/api/useUserCredits";
import { useStorageOverview } from "@/lib/hooks/api/useStorageOverview";
import { isFreeTierEntitled, offeredPlans } from "./planVisibility";
import {
  chargeAmount,
  currentPlanCode,
  formatPlanStorage,
  isManagedByConsole,
  isUpgrade,
  managedByLabel,
  type DrivePlan,
  type DrivePlanCode,
} from "@/lib/types/drive-plans";

import type { DrivePlanAction } from "./DrivePlanCard";
import DrivePlanFlowDialog, { type DrivePlanFlow } from "./DrivePlanFlowDialog";
import DrivePlansGrid from "./DrivePlansGrid";
import DriveSubscribeDialog from "./DriveSubscribeDialog";
import type { PaymentRail } from "./PaymentMethodChoice";
import { BILLING_ROUTE } from "@/app/lib/routes";

/** How long to wait for the on-chain write to show up in the subscription read. */
const CONFIRM_TIMEOUT_MS = 60_000;
/** How often to re-read the subscription while waiting for it. */
const CONFIRM_POLL_MS = 3_000;

interface PendingWrite {
  kind: "plan" | "cancel";
  target?: DrivePlanCode;
  startedAt: number;
}

/** Every read the plan surfaces share, refreshed together after a write. */
const REFRESH_KEYS = [
  ["drive-subscription"],
  ["user-credits"],
  ["storage-overview"],
  ["drive-subscription-history"],
];

/**
 * The plans and everything that happens when one is chosen: confirm, the
 * write, the wait for the chain to agree, and the success or error card.
 * Logic mirrors the console's plans page; only the card design differs.
 */
const DrivePlansSection: FC<{
  className?: string;
  /** An info button beside the heading. */
  titleInfo?: ReactNode;
  /**
   * The cards between anything the account must act on and the plans
   * (usage, balance), as Drive web orders the page.
   */
  summary?: ReactNode;
}> = ({ className, titleInfo, summary }) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [pending, setPending] = useState<PendingWrite | null>(null);
  const [confirm, setConfirm] = useState<{
    plan: DrivePlan;
    action: DrivePlanAction;
  } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [flow, setFlow] = useState<DrivePlanFlow | null>(null);
  const [rail, setRail] = useState<PaymentRail>("card");
  const [pendingIntent, setPendingIntent] = useState<string | null>(null);

  const { data: plans, isLoading: isPlansLoading, refetch: refetchPlans } = useDrivePlans();
  const {
    data: subscription,
    isLoading: isSubLoading,
    refetch: refetchSubscription,
  } = useDriveSubscription({
    refetchInterval: pending ? CONFIRM_POLL_MS : false,
  });
  const { data: creditsData } = useUserCredits();
  // Only for `freeTierEntitled` — whether the free card is an offer this
  // account could ever take. The plan itself still comes from the
  // subscription rail.
  const { data: overview } = useStorageOverview();
  const subscribe = useSubscribeDrivePlan();
  const change = useChangeDrivePlan();
  const cancel = useCancelDriveSubscription();
  const cardCheckout = useStartDriveCardCheckout();
  const intent = useDriveCheckoutIntent(pendingIntent);

  // Credits come back scaled by 10^18; plan prices are plain credits.
  const credits = useMemo(
    () =>
      creditsData === undefined ? null : Number(creditsData.planck) / 1e18,
    [creditsData],
  );
  const code = currentPlanCode(subscription);
  const managedElsewhere = !isManagedByConsole(subscription);
  const isWriting =
    subscribe.isPending ||
    change.isPending ||
    cancel.isPending ||
    cardCheckout.isPending;
  const busyPlanCode =
    pending?.kind === "plan"
      ? (pending.target ?? null)
      : (confirm?.plan.code ?? null);

  const refresh = () => {
    for (const key of REFRESH_KEYS)
      void queryClient.invalidateQueries({ queryKey: key });
  };

  // The write landed once the read agrees with what we asked for.
  useEffect(() => {
    if (!pending || !subscription) return;
    const done =
      pending.kind === "cancel"
        ? !subscription.active
        : subscription.active && subscription.plan === pending.target;
    if (!done) return;
    refresh();
    if (pending.kind === "plan") {
      setFlow((f) => (f ? { stage: "success", plan: f.plan } : f));
    } else {
      setConfirmCancel(false);
      toast.success("Subscription cancelled. You are back on the Free plan.");
    }
    setPending(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscription, pending]);

  // Stop waiting eventually rather than polling forever if the chain is slow.
  const startedAt = pending?.startedAt ?? null;
  const pendingKind = pending?.kind ?? null;
  useEffect(() => {
    if (startedAt === null) return;
    const remaining = Math.max(
      0,
      CONFIRM_TIMEOUT_MS - (Date.now() - startedAt),
    );
    const timer = setTimeout(() => {
      const message =
        "Still confirming on chain. This page will catch up shortly. Refresh if it has not in a minute.";
      if (pendingKind === "plan")
        setFlow((f) =>
          f ? { stage: "error", plan: f.plan, message, retry: "confirm" } : f,
        );
      else {
        setConfirmCancel(false);
        toast.info(message);
      }
      setPending(null);
    }, remaining);
    return () => clearTimeout(timer);
  }, [startedAt, pendingKind]);

  // A card payment ends the same way a balance payment does.
  const intentStatus = intent.data?.status;
  const intentPlan = intent.data?.plan;
  const intentError = intent.data?.error;
  useEffect(() => {
    if (!pendingIntent) return;
    if (intentStatus === "fulfilled") {
      refresh();
      const plan = plans?.find((p) => p.code === intentPlan);
      if (plan) setFlow({ stage: "success", plan });
      setPendingIntent(null);
    } else if (intentStatus === "failed") {
      const plan = plans?.find((p) => p.code === intentPlan);
      if (plan)
        setFlow({
          stage: "error",
          plan,
          message: intentError ?? "The card payment did not go through.",
          retry: "card",
        });
      setPendingIntent(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingIntent, intentStatus, intentPlan, intentError, plans]);

  const creditsShortFor = (plan: DrivePlan) => {
    const cost = chargeAmount(plan, "monthly");
    return credits !== null && cost > credits;
  };

  // Card is the default rail. It is the one that works for everyone: paying
  // from credits needs a balance the account may not have, and a new
  // subscriber almost never does. The user can flip it.
  useEffect(() => {
    if (confirm?.action === "subscribe") setRail("card");
  }, [confirm?.plan.code, confirm?.action]);

  const actionFor = (plan: DrivePlan): DrivePlanAction => {
    if (plan.code === code) return plan.is_free ? "none" : "cancel";
    // The free card used to return "none" here for every account, and
    // "none" is labelled "Current Plan" — so it said so even next to a
    // paid plan showing "Cancel subscription", two cards claiming to be
    // the one in use. It is the plan UNDERNEATH a subscription: what
    // cancelling returns you to, not what you are on.
    if (plan.is_free) return "default";
    if (!subscription?.active) return "subscribe";
    const current = plans?.find((p) => p.code === code);
    return isUpgrade(current, plan) ? "upgrade" : "downgrade";
  };

  const disabledReasonFor = (plan: DrivePlan, action: DrivePlanAction) => {
    if (action === "current" || action === "none" || action === "default") return undefined;
    if (managedElsewhere) return `Managed in ${managedByLabel(subscription)}`;
    return undefined;
  };

  const runPlanWrite = (plan: DrivePlan, action: DrivePlanAction) => {
    const target = plan.code as Exclude<DrivePlanCode, "free">;
    setConfirm(null);
    setFlow({ stage: "processing", plan });
    const write = action === "subscribe" ? subscribe : change;
    write.mutate(
      { plan: target, period: "monthly" },
      {
        onSuccess: () =>
          setPending({ kind: "plan", target, startedAt: Date.now() }),
        onError: (err) =>
          setFlow({
            stage: "error",
            plan,
            message: err.message || "The plan could not be changed.",
            retry: "balance",
          }),
      },
    );
  };

  const runCardCheckout = (plan: DrivePlan, again = false) => {
    const failed = (message: string) =>
      setFlow({ stage: "error", plan, message, retry: "card" });
    // From the error card there is no confirm dialog to show the wait.
    if (again) setFlow({ stage: "processing", plan });
    cardCheckout.mutate(
      { plan: plan.code as Exclude<DrivePlanCode, "free">, period: "monthly" },
      {
        onSuccess: (out) => {
          setConfirm(null);
          setPendingIntent(out.intent_id);
          // Not `processing`: the payment happens in the browser and may
          // never come back, so the card must be dismissible. The intent
          // keeps polling while it is open and flips to success/error.
          setFlow({ stage: "browser", plan });
          openUrl(out.checkout_url).catch(() => {
            setPendingIntent(null);
            failed("Your browser could not be opened for the card payment.");
          });
        },
        onError: (err) => {
          const message = err.message || "Could not start the card payment";
          if (again) failed(message);
          else toast.error(message);
        },
      },
    );
  };

  const runCancel = () => {
    cancel.mutate(undefined, {
      onSuccess: () => setPending({ kind: "cancel", startedAt: Date.now() }),
      onError: (err) => {
        setConfirmCancel(false);
        toast.error(err.message || "Could not cancel the subscription");
      },
    });
  };

  const onAction = (plan: DrivePlan, action: DrivePlanAction) => {
    if (action === "cancel") setConfirmCancel(true);
    else if (
      action === "subscribe" ||
      action === "upgrade" ||
      action === "downgrade"
    )
      setConfirm({ plan, action });
  };

  // Arriving with ?plan=<code> from the empty Drive opens that plan's confirm
  // once the reads have landed, then clears the param so a refresh does not.
  const requestedPlan = searchParams.get("plan");
  const openedRequestedRef = useRef(false);
  useEffect(() => {
    if (!requestedPlan || openedRequestedRef.current) return;
    if (!plans || !subscription) return;
    openedRequestedRef.current = true;
    // Clear ?plan= so a refresh does not reopen the dialog. Replaces with
    // the page this section now lives on — replacing with the old plans
    // route would bounce the user out through its redirect and back.
    router.replace(BILLING_ROUTE);
    const plan = plans.find((p) => p.code === requestedPlan);
    if (!plan) return;
    const action = actionFor(plan);
    if (
      action === "subscribe" ||
      action === "upgrade" ||
      action === "downgrade"
    )
      setConfirm({ plan, action });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedPlan, plans, subscription]);

  const freePlan = plans?.find((p) => p.is_free);

  const visiblePlans = offeredPlans(plans, overview?.freeTierEntitled) ?? [];

  return (
    <>
      {summary}

      <section
        id={PLANS_SECTION_ID}
        aria-labelledby={`${PLANS_SECTION_ID}-title`}
        className={cn("flex scroll-mt-4 flex-col gap-3", className)}
      >
        <div className="flex items-center gap-1.5">
          <h2 id={`${PLANS_SECTION_ID}-title`} className={STORAGE_PLAN_HEADING}>
            Plans
          </h2>
          {titleInfo}
        </div>
        <div>
          {isPlansLoading || isSubLoading ? (
            <div
              aria-label="Loading plans"
              className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]"
            >
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[305px] animate-pulse rounded-panel bg-drive-skeleton motion-reduce:animate-none"
                />
              ))}
            </div>
          ) : !plans || !subscription ? (
            // While the plan the account is on is not known, no plan can be
            // offered: it may be paying for one of these already.
            <div
              role="alert"
              className="flex flex-col items-start gap-2.5 rounded-panel border border-dashed border-drive-border p-6"
            >
              <p className="text-body-03 text-drive-text-muted">
                {plans ? "Couldn't load your plan right now." : "Couldn't load the plans right now."}
              </p>
              <Button variant="secondary" size="compact" onClick={() => {
                if (!plans) void refetchPlans();
                if (!subscription) void refetchSubscription();
              }}>
                Try again
              </Button>
            </div>
          ) : plans.length === 0 ? (
            <p className="rounded-panel border border-dashed border-drive-border p-6 text-body-03 text-drive-text-muted">
              No plans available right now.
            </p>
          ) : (
            <DrivePlansGrid
              plans={visiblePlans}
              currentCode={code}
              actionFor={actionFor}
              disabledReasonFor={disabledReasonFor}
              busyPlanCode={busyPlanCode}
              disabled={isWriting || pending !== null}
              onAction={onAction}
            />
          )}
        </div>
      </section>

      <DriveSubscribeDialog
        open={confirm !== null}
        plan={confirm?.plan ?? null}
        action={confirm?.action ?? null}
        rail={rail}
        onRailChange={setRail}
        credits={credits}
        creditsShort={confirm ? creditsShortFor(confirm.plan) : false}
        isWriting={isWriting}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.action === "subscribe" && rail === "card") {
            runCardCheckout(confirm.plan);
            return;
          }
          // The dialog's button is disabled in this state; this is the belt
          // to that brace, so a stale click can never send a write the API
          // would refuse with 402.
          if (
            confirm.action === "subscribe" &&
            rail === "credits" &&
            creditsShortFor(confirm.plan)
          )
            return;
          runPlanWrite(confirm.plan, confirm.action);
        }}
        onClose={() => setConfirm(null)}
      />

      <ConfirmDialog
        open={confirmCancel}
        title="Cancel subscription"
        description={
          // An unentitled account has no free tier to fall back to, so
          // cancelling leaves it with no storage at all rather than with a
          // smaller allowance. Promising the Free plan there would be the
          // one sentence that matters being wrong.
          !isFreeTierEntitled(overview?.freeTierEntitled)
            ? "You will be left without a storage plan. Uploads stop, and files already stored are removed after 30 days without a plan."
            : `You will go back to the Free plan${
                freePlan
                  ? ` with ${formatPlanStorage(freePlan.storage_bytes)} of storage`
                  : ""
              }. If you are storing more than that, uploads pause until you are under the limit again.`
        }
        confirmText={
          cancel.isPending || pending?.kind === "cancel"
            ? "Cancelling…"
            : "Cancel subscription"
        }
        cancelText="Keep my plan"
        variant="danger"
        isLoading={cancel.isPending || pending?.kind === "cancel"}
        confirmDisabled={cancel.isPending || pending !== null}
        onOpenChange={(open) => {
          if (!open && !cancel.isPending && pending?.kind !== "cancel")
            setConfirmCancel(false);
        }}
        onConfirm={runCancel}
      />

      <DrivePlanFlowDialog
        flow={flow}
        onContinue={() => setFlow(null)}
        onDismissBrowser={() => {
          // Stop polling the intent. A payment finished later shows up when
          // the window has focus again (`useDriveSubscription`).
          setPendingIntent(null);
          setFlow(null);
        }}
        onRetry={() => {
          if (flow?.stage !== "error") return;
          const { plan, retry } = flow;
          if (retry === "confirm") {
            // The write was accepted: sending it again could charge twice.
            setFlow({ stage: "processing", plan });
            setPending({ kind: "plan", target: plan.code, startedAt: Date.now() });
            void refetchSubscription();
            return;
          }
          const action = actionFor(plan);
          if (retry === "card") {
            if (action === "subscribe") runCardCheckout(plan, true);
            else setFlow(null);
            return;
          }
          if (
            action === "subscribe" ||
            action === "upgrade" ||
            action === "downgrade"
          )
            runPlanWrite(plan, action);
          else setFlow(null);
        }}
        onBack={() => {
          if (!flow) return;
          const action = actionFor(flow.plan);
          setFlow(null);
          if (
            action === "subscribe" ||
            action === "upgrade" ||
            action === "downgrade"
          )
            setConfirm({ plan: flow.plan, action });
        }}
      />
    </>
  );
};

export default DrivePlansSection;
