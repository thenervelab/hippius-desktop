"use client";

import { useEffect, useMemo, useRef, useState, type FC, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
  isManagedByConsole,
  drivePlanLabel,
  planAllowsSharedDrives,
  managedByLabel,
  type DrivePlan,
  type DrivePlanCode,
} from "@/lib/types/drive-plans";

import DriveCancelPlanDialog from "./DriveCancelPlanDialog";
import DriveSwitchPaymentDialog from "./DriveSwitchPaymentDialog";
import { DrivePaymentSwitchedBanner, DriveSwitchStepBanner } from "./DriveSwitchBanners";
import AutoTopUpDialog from "@/components/page-sections/billing/AutoTopUpDialog";
import {
  useClearDrivePaymentSwitch,
  useDrivePaymentSwitch,
  useMarkDrivePaymentSwitchSubscribing,
} from "@/lib/hooks/api/useDrivePaymentSwitch";
import type { DriveFunding } from "@/lib/types/drive-plans";
import {
  drivePlanAction,
  drivePlanWriteIsSubscribe,
  drivePlanWriteOutcome,
  isBackendBilled,
  pendingPaymentPlan,
  planBadge,
  type DrivePlanAction,
} from "./planActions";
import { formatBillingDate, paysByCard } from "@/components/page-sections/billing/storagePlan";
import { useStripePages } from "@/components/page-sections/billing/useStripePages";
import DrivePlanFlowDialog, { type DrivePlanFlow } from "./DrivePlanFlowDialog";
import DrivePlansGrid, { plansGridColumns } from "./DrivePlansGrid";
import DriveSubscribeDialog from "./DriveSubscribeDialog";
import type { PaymentRail } from "./PaymentMethodChoice";
import { BILLING_ROUTE } from "@/app/lib/routes";

/** Cards drawn while the plans load: the five the service offers. */
const LOADING_PLAN_COUNT = 5;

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
  // A payment switch reads the subscription: step 2 landing is seen at once.
  ["drive-payment-switch"],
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
  // Switch payment, from the held plan's menu: step 1 in the dialog, step 2
  // from the banner, the switch itself kept by Rust (`payment_switch.rs`).
  const [switchOpen, setSwitchOpen] = useState(false);
  // Step 2 landed: said in green until the page is left.
  const [switched, setSwitched] = useState<{ funding: DriveFunding; plan: string } | null>(null);
  const [autoTopUpOpen, setAutoTopUpOpen] = useState(false);
  // A subscribe opened from step 2 starts on the balance, not the default card.
  const preferCreditsRef = useRef(false);
  // The plan a Resume or Keep write is under way for.
  const [keepTarget, setKeepTarget] = useState<string | null>(null);

  const { data: plans, isLoading: isPlansLoading, refetch: refetchPlans } = useDrivePlans();
  const {
    data: subscription,
    isLoading: isSubLoading,
    refetch: refetchSubscription,
  } = useDriveSubscription({
    refetchInterval: pending ? CONFIRM_POLL_MS : false,
  });
  const { data: creditsData } = useUserCredits();
  // Read every 3 s while a chain cancel confirms, every 30 s once the old
  // plan's end date has passed, and again when the window comes back.
  const [switchPollMs, setSwitchPollMs] = useState<number | false>(false);
  const { data: switchView } = useDrivePaymentSwitch({ refetchInterval: switchPollMs });
  const markSubscribing = useMarkDrivePaymentSwitchSubscribing();
  const clearSwitch = useClearDrivePaymentSwitch();
  // Only for `freeTierEntitled` — whether the free card is an offer this
  // account could ever take. The plan itself still comes from the
  // subscription rail.
  const { data: overview } = useStorageOverview();
  const subscribe = useSubscribeDrivePlan();
  const change = useChangeDrivePlan();
  const cancel = useCancelDriveSubscription();
  const cardCheckout = useStartDriveCardCheckout();
  const intent = useDriveCheckoutIntent(pendingIntent);
  // The card is changed on Stripe's billing page, in the browser.
  const stripe = useStripePages();
  useEffect(() => {
    if (stripe.error) toast.error(stripe.error);
  }, [stripe.error]);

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
    keepTarget ??
    (pending?.kind === "plan"
      ? (pending.target ?? null)
      : cancel.isPending || pending?.kind === "cancel"
        ? code
        : (confirm?.plan.code ?? null));
  const backendBilled = isBackendBilled(subscription);
  const paymentPending = pendingPaymentPlan(subscription);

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
      // Only an account with a free tier falls back to it; the cancel
      // dialog makes the same distinction.
      toast.success(
        isFreeTierEntitled(overview?.freeTierEntitled)
          ? "Subscription cancelled. You are back on the Free plan."
          : "Subscription cancelled.",
      );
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
        "Still confirming. Check again in a minute.";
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
    if (confirm?.action !== "subscribe") return;
    setRail(preferCreditsRef.current ? "credits" : "card");
    preferCreditsRef.current = false;
  }, [confirm?.plan.code, confirm?.action]);

  // Drive web's rules (`planActions.ts`). Free beside a paid plan that can
  // still be cancelled says Choose, and choosing it is cancelling; beside a
  // plan already ending it offers nothing.
  const currentPlan = plans?.find((p) => p.code === code);
  const currentAction = currentPlan ? drivePlanAction(subscription, plans, currentPlan) : null;
  const actionFor = (plan: DrivePlan): DrivePlanAction => {
    const own = drivePlanAction(subscription, plans, plan);
    if (plan.is_free && own === "none" && plan.code !== code && currentAction === "cancel") return "cancel";
    return own;
  };

  const disabledReasonFor = (plan: DrivePlan, action: DrivePlanAction) => {
    if (action === "current" || action === "none" || action === "scheduled") return undefined;
    if (managedElsewhere) return `Managed in ${managedByLabel(subscription)}`;
    // The backend refuses a plan change while a fee is still being charged;
    // cancelling stays open.
    if (paymentPending && action !== "cancel") return "A plan payment is still being charged";
    return undefined;
  };

  const runPlanWrite = (plan: DrivePlan, action: DrivePlanAction) => {
    const target = plan.code as Exclude<DrivePlanCode, "free">;
    setConfirm(null);
    setFlow({ stage: "processing", plan });
    // From an active Free row a paid plan is a change of that row.
    const write = drivePlanWriteIsSubscribe(subscription, action) ? subscribe : change;
    write.mutate(
      { plan: target, period: "monthly" },
      {
        onSuccess: (out) => {
          const outcome = drivePlanWriteOutcome(out, plan);
          switch (outcome.kind) {
            case "awaiting-chain":
              // Accepted: from here on it is only waited for, never sent again.
              setPending({ kind: "plan", target, startedAt: Date.now() });
              return;
            case "granted":
              refresh();
              setFlow({ stage: "success", plan });
              return;
            case "payment-pending":
              // Not the success card yet: the plan starts once its fee is charged.
              refresh();
              setFlow(null);
              toast.info(outcome.message);
              return;
            case "scheduled":
              // Nothing was bought: the move is booked for the period's end.
              refresh();
              setFlow(null);
              toast.success(outcome.message);
              return;
            case "unchanged":
              // The answer says nothing changed, so nothing was charged.
              refresh();
              setFlow({ stage: "error", plan, message: outcome.message, retry: "balance" });
              return;
          }
        },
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
    // Read before the answer moves the plan: a backend plan runs to the end
    // of its period, so there is no chain write to wait for.
    const endsOn = backendBilled ? formatBillingDate(subscription?.period_end) : null;
    cancel.mutate(undefined, {
      onSuccess: () => {
        if (backendBilled) {
          setConfirmCancel(false);
          refresh();
          toast.success(
            endsOn
              ? `Your plan ends on ${endsOn}. Choose it again before then to keep it.`
              : "Your plan ends at the end of this period. Choose it again before then to keep it.",
          );
          return;
        }
        setPending({ kind: "cancel", startedAt: Date.now() });
      },
      onError: (err) => {
        setConfirmCancel(false);
        toast.error(err.message || "Could not cancel the subscription");
      },
    });
  };

  // Resume a backend plan set to end, or undo its booked move down: both
  // are choosing the current plan again. Nothing is charged.
  const runKeepPlan = (plan: DrivePlan, action: DrivePlanAction) => {
    setKeepTarget(plan.code);
    change.mutate(
      { plan: plan.code as Exclude<DrivePlanCode, "free">, period: "monthly" },
      {
        onSuccess: () => {
          refresh();
          // A resume undoes step 1 of a payment switch too.
          if (switchView?.switch) clearSwitch.mutate();
          toast.success(
            action === "resume"
              ? `${drivePlanLabel(plan)} is back on. It renews as before.`
              : `You stay on the ${drivePlanLabel(plan)} plan.`,
          );
        },
        onError: (err) => {
          // A stale read (already resumed elsewhere) is refused; reading
          // again shows the real state either way.
          refresh();
          toast.error(err.message || "Could not change your plan");
        },
        onSettled: () => setKeepTarget(null),
      },
    );
  };

  const onAction = (plan: DrivePlan, action: DrivePlanAction) => {
    if (action === "cancel") setConfirmCancel(true);
    else if (action === "resume" || action === "keep") runKeepPlan(plan, action);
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

  // Where a payment switch stands, as Rust said. Rust's read changes
  // nothing: a finished switch (`done`) is shown in green and then cleared
  // from here, and a stale one (undone elsewhere, too old) is cleared too.
  const switchStage = switchView?.stage;
  const pendingSwitch = switchView?.switch ?? null;
  const switchPlan = pendingSwitch ? plans?.find((p) => p.code === pendingSwitch.plan) : undefined;
  const stageKind = switchStage?.kind;
  const stageDue = switchStage?.kind === "waiting" && switchStage.due;
  const doneFunding = switchStage?.kind === "done" ? switchStage.funding : null;
  useEffect(() => {
    setSwitchPollMs(stageKind === "ending" ? CONFIRM_POLL_MS : stageDue ? 30_000 : false);
  }, [stageKind, stageDue]);
  useEffect(() => {
    if (stageKind === "stale") {
      clearSwitch.mutate();
      return;
    }
    if (!doneFunding || !pendingSwitch) return;
    setSwitched({ funding: doneFunding, plan: pendingSwitch.plan });
    clearSwitch.mutate();
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageKind, doneFunding]);
  // Read again at the old plan's end date, so Subscribe opens on time on a
  // page left open (a timer at most a day long).
  const switchEndsAt = switchStage?.kind === "waiting" ? switchStage.endsAt : null;
  useEffect(() => {
    if (!switchEndsAt) return;
    const wait = Date.parse(switchEndsAt) - Date.now();
    if (!(wait > 0)) return;
    const timer = setTimeout(
      () => void queryClient.invalidateQueries({ queryKey: ["drive-payment-switch"] }),
      Math.min(wait + 1_000, 86_400_000),
    );
    return () => clearTimeout(timer);
  }, [switchEndsAt, queryClient]);

  // Step 2: subscribe again the other way, once the old plan has ended.
  // Account Balance opens the page's subscribe dialog on the balance
  // (Figma's frame 04); card is the page's own Stripe checkout, which
  // collects the card. Both keep their own guards.
  const runSwitchSubscribe = () => {
    if (!pendingSwitch || !switchPlan || switchStage?.kind !== "ended") return;
    const action = actionFor(switchPlan);
    if (action !== "subscribe" || disabledReasonFor(switchPlan, action)) return;
    markSubscribing.mutate();
    if (pendingSwitch.to === "card") {
      runCardCheckout(switchPlan);
    } else {
      preferCreditsRef.current = true;
      setConfirm({ plan: switchPlan, action });
    }
  };
  const switchedPlan = switched ? plans?.find((p) => p.code === switched.plan) : undefined;

  const freePlan = plans?.find((p) => p.is_free);
  // What the account stores against Free: over it, the smallest paid plan
  // that fits is where an automatic move would land (Drive web's dialog).
  const fitPlan =
    overview && !overview.usedPending && freePlan && overview.usedBytes > freePlan.storage_bytes
      ? ([...(plans ?? [])]
          .filter((p) => !p.is_free && p.storage_bytes >= overview.usedBytes)
          .sort((a, b) => a.storage_bytes - b.storage_bytes)[0] ?? null)
      : null;

  const visiblePlans = offeredPlans(plans, overview?.freeTierEntitled) ?? [];

  return (
    <>
      {pendingSwitch &&
      switchPlan &&
      (switchStage?.kind === "waiting" || switchStage?.kind === "ending" || switchStage?.kind === "ended") ? (
        <DriveSwitchStepBanner
          stage={switchStage}
          to={pendingSwitch.to}
          planName={drivePlanLabel(switchPlan)}
          freeTierEntitled={isFreeTierEntitled(overview?.freeTierEntitled)}
          onSubscribe={runSwitchSubscribe}
          subscribing={isWriting || pendingIntent !== null}
          onUndo={
            switchStage.kind === "waiting" && currentPlan && currentAction === "resume" && !managedElsewhere
              ? () => runKeepPlan(currentPlan, "resume")
              : undefined
          }
          undoing={keepTarget !== null}
          onDismiss={() => clearSwitch.mutate()}
        />
      ) : null}
      {switched && switchedPlan && subscription?.active ? (
        <DrivePaymentSwitchedBanner
          funding={switched.funding}
          planName={drivePlanLabel(switchedPlan)}
          price={switchedPlan.price_credits_monthly}
          subscription={subscription}
          credits={creditsData ? creditsData.planck : null}
          onAutoTopUp={() => setAutoTopUpOpen(true)}
        />
      ) : null}
      {autoTopUpOpen ? <AutoTopUpDialog open onClose={() => setAutoTopUpOpen(false)} /> : null}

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
              className={cn("grid gap-3", plansGridColumns(LOADING_PLAN_COUNT))}
            >
              {Array.from({ length: LOADING_PLAN_COUNT }).map((_, i) => (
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
              extraFor={(plan) => {
                const badge = planBadge(subscription, plan, drivePlanAction(subscription, plans, plan), currentAction);
                // The plan held: its menu switches how it is paid and, paid
                // by card, changes the card. Not while a fee is being charged.
                const ownPlan = plan.code === code && currentAction === "cancel" && !managedElsewhere && !paymentPending;
                return {
                  badge: badge?.text,
                  badgeTone: badge?.tone,
                  onSwitchPayment: ownPlan ? () => setSwitchOpen(true) : undefined,
                  onUpdateCard: ownPlan && paysByCard(subscription) ? () => void stripe.manage() : undefined,
                };
              }}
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

      {currentPlan && currentAction === "cancel" ? (
        <DriveSwitchPaymentDialog
          open={switchOpen}
          onClose={() => setSwitchOpen(false)}
          to={paysByCard(subscription) ? "credits" : "card"}
          plan={currentPlan}
          subscription={subscription}
          credits={creditsData ? creditsData.planck : null}
          onStarted={() => {
            setSwitched(null);
            refresh();
          }}
        />
      ) : null}

      <DriveCancelPlanDialog
        open={confirmCancel}
        planName={currentPlan ? drivePlanLabel(currentPlan) : (subscription?.plan_name ?? "this plan")}
        endsOn={backendBilled ? formatBillingDate(subscription?.period_end) : null}
        periodEnd={backendBilled ? (subscription?.period_end ?? null) : null}
        // An unentitled account has no free tier to fall back to, so
        // cancelling leaves it with no storage at all: promising the Free
        // plan there would be the one sentence that matters being wrong.
        freePlan={isFreeTierEntitled(overview?.freeTierEntitled) ? (freePlan ?? null) : null}
        usedBytes={overview && !overview.usedPending ? overview.usedBytes : null}
        usedDisplay={overview && !overview.usedPending ? overview.usedDisplay : null}
        fitPlan={fitPlan}
        losesSharedDrives={currentPlan ? planAllowsSharedDrives(currentPlan.code) : false}
        busy={cancel.isPending || pending?.kind === "cancel"}
        blocked={pending !== null || subscribe.isPending || change.isPending || cardCheckout.isPending}
        onKeep={() => {
          if (!cancel.isPending && pending?.kind !== "cancel") setConfirmCancel(false);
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
