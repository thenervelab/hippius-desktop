"use client";

import type { FC } from "react";
import { ArrowRightLeft, CheckCircle2, CreditCard, MoreVertical, XCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import IconButton from "@/components/ui/IconButton";
import Menu, { type MenuItem } from "@/components/ui/Menu";
import {
  drivePlanLabel,
  formatPlanPrice,
  formatPlanStorage,
  isMostPopularDrivePlan,
  type DrivePlan,
  type DrivePlanCode,
} from "@/lib/types/drive-plans";
import { cn } from "@/lib/utils";

import type { DrivePlanAction } from "./planActions";
import { planFeatures } from "./planFeatures";

export type { DrivePlanAction } from "./planActions";

export interface DrivePlanCardProps {
  plan: DrivePlan;
  /** The row of plans the card sits in, to name the plan below ("Everything in Free, plus:"). */
  plans?: readonly DrivePlan[];
  action: DrivePlanAction;
  isCurrent: boolean;
  isBusy: boolean;
  /** Blocks the action without a reason, e.g. while another write settles. */
  disabled?: boolean;
  /** Disables the action and says why, on hover. */
  disabledReason?: string;
  /** A short status beside the name: "Ends Dec 16", "From Dec 16". */
  badge?: string;
  badgeTone?: "warning" | "neutral" | "accent";
  onAction: () => void;
  /** The paid plan's menu: Switch payment and Update card, when offered. Cancel plan is always there. */
  onSwitchPayment?: () => void;
  onUpdateCard?: () => void;
}

const BUSY_LABEL: Record<DrivePlanAction, string> = {
  current: "Current plan",
  subscribe: "Subscribing…",
  upgrade: "Upgrading…",
  downgrade: "Downgrading…",
  cancel: "Cancelling…",
  resume: "Resuming…",
  keep: "Working…",
  scheduled: "Scheduled",
  none: "Current plan",
};

/**
 * The button's words, as on Drive web: every plan the account can move to
 * says Choose; the plan held keeps its own state (Current plan, or Resume
 * while it is ending).
 */
function actionLabel(action: DrivePlanAction, plan: DrivePlan, isCurrent: boolean): string {
  switch (action) {
    case "subscribe":
    case "upgrade":
    case "downgrade":
    case "keep":
      return "Choose";
    case "cancel":
      return isCurrent ? "Current plan" : "Choose";
    case "resume":
      return `Resume ${drivePlanLabel(plan)}`;
    case "scheduled":
      return "Scheduled";
    default:
      return "Current plan";
  }
}

/** One line under the storage on each card, saying who the plan is for. */
const PLAN_BLURB: Partial<Record<DrivePlanCode, string>> = {
  free: "For trying Hippius.",
  solo: "For personal files.",
  duo: "For small teams.",
  max: "For big video libraries.",
  scale: "For studios and teams.",
};

/** A card's rows (name, price, storage, blurb, list, button) as a subgrid, so they line up across cards. */
const PLAN_CARD_ROWS = "row-span-6 grid grid-rows-subgrid gap-y-2.5";

const Pill: FC<{ tone: "accent" | "warning" | "neutral"; children: string }> = ({ tone, children }) => (
  <span
    className={cn(
      "shrink-0 whitespace-nowrap rounded-full px-2 py-[3px] text-body-04",
      tone === "accent" && "bg-drive-accent/10 text-drive-accent-link",
      tone === "warning" && "bg-drive-warning/15 text-drive-text-menu",
      tone === "neutral" && "bg-drive-muted text-drive-text-menu",
    )}
  >
    {children}
  </span>
);

/**
 * One plan, as Drive web draws it: name, price, storage, who it is for,
 * what it adds to the plan below, and the one thing this account can do
 * with it. The paid plan held says Current plan, and its menu (the dots by
 * its name) holds Switch payment, Update card and Cancel plan.
 */
const DrivePlanCard: FC<DrivePlanCardProps> = ({
  plan,
  plans,
  action,
  isCurrent,
  isBusy,
  disabled,
  disabledReason,
  badge,
  badgeTone = "warning",
  onAction,
  onSwitchPayment,
  onUpdateCard,
}) => {
  const ownPaidPlan = action === "cancel" && isCurrent;
  const isInert = ownPaidPlan || action === "current" || action === "none" || action === "scheduled";
  const popular = isMostPopularDrivePlan(plan);
  const features = planFeatures(plan, plans);
  const leads = action === "resume" || (popular && (action === "subscribe" || action === "upgrade"));
  const label = actionLabel(action, plan, isCurrent);
  const name = drivePlanLabel(plan);

  const menuBlocked = isBusy || !!disabled || !!disabledReason;
  // Each item opens a dialog once the menu has finished closing: a dialog
  // opened while the menu still holds the pointer lock inherits it.
  const afterMenu = (run?: () => void) => (run ? () => window.setTimeout(run, 0) : undefined);
  const menuItems: MenuItem[] = [
    {
      label: "Switch payment",
      icon: <ArrowRightLeft aria-hidden className="size-4" />,
      onSelect: afterMenu(onSwitchPayment),
      hidden: !onSwitchPayment,
      disabled: menuBlocked,
      disabledReason,
    },
    {
      label: "Update card",
      icon: <CreditCard aria-hidden className="size-4" />,
      onSelect: onUpdateCard,
      hidden: !onUpdateCard,
      disabled: menuBlocked,
      disabledReason,
    },
    {
      label: "Cancel plan",
      icon: <XCircle aria-hidden className="size-4" />,
      onSelect: afterMenu(onAction),
      destructive: true,
      disabled: menuBlocked,
      disabledReason,
    },
  ];

  return (
    <article
      aria-current={isCurrent ? "true" : undefined}
      aria-label={`${name} plan`}
      className={cn(
        PLAN_CARD_ROWS,
        "min-w-0 rounded-panel border bg-drive-surface p-4",
        // The popular plan's heavier line is drawn inside the 1px border, so
        // its content starts where every other card's does.
        popular ? "border-drive-accent ring-[0.5px] ring-inset ring-drive-accent" : "border-drive-border",
      )}
    >
      {/* A fixed height: a pill or the menu never pushes the price down. */}
      <div className="flex h-6 items-center justify-between gap-2">
        <span className="truncate text-body-03 text-drive-text-menu">{name}</span>
        <span className="flex shrink-0 items-center gap-1">
          {badge ? <Pill tone={badgeTone}>{badge}</Pill> : popular && !isCurrent ? <Pill tone="accent">Popular</Pill> : null}
          {ownPaidPlan ? (
            <Menu label={`${name} plan options`} items={menuItems} align="end">
              <IconButton
                label={`${name} plan options`}
                variant="ghost"
                size="xs"
                className="-my-1 -mr-1.5 text-drive-text-stat"
              >
                <MoreVertical aria-hidden />
              </IconButton>
            </Menu>
          ) : null}
        </span>
      </div>

      <p className="flex items-baseline gap-1">
        <span className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] text-drive-text-menu tabular-nums">
          {plan.is_free ? "$0" : formatPlanPrice(plan)}
        </span>
        <span className="text-[13px] leading-[18px] text-drive-text-stat">/ month</span>
      </p>
      <p className="font-mono text-mono-stat uppercase text-drive-text-account">
        {formatPlanStorage(plan.storage_bytes)} Storage
      </p>
      {/* Every row is drawn, empty or not, so the cards keep the same rows. */}
      <p className="text-[13px] leading-[17px] text-drive-text-stat">{PLAN_BLURB[plan.code] ?? ""}</p>

      {features.items.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          <hr className="border-drive-border" />
          <div className="flex flex-col gap-1.5">
            {features.base ? (
              <p className="text-[12px] leading-[17px] text-drive-text-stat">{features.base}</p>
            ) : null}
            <ul className="flex flex-col gap-1.5">
              {features.items.map((feature) => (
                <li
                  key={feature}
                  className="flex items-start gap-2 text-[13px] leading-[17px] text-drive-text-account"
                >
                  <CheckCircle2 aria-hidden className="mt-px size-3.5 shrink-0 text-drive-success" />
                  <span className="min-w-0">{feature}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div />
      )}

      {/* Free beside a paid plan already ending has nothing to offer: no
          button at all, since any word on a disabled one reads as a status. */}
      {action === "none" && !isCurrent ? (
        <div />
      ) : (
        <Button
          variant={leads ? "primary" : "secondary"}
          size="compact"
          className={cn(
            "w-full self-end",
            // A state, not an action: flat grey with quiet text.
            isInert && "border-transparent bg-drive-muted text-drive-text-stat/60 shadow-none disabled:opacity-100",
          )}
          onClick={isInert ? undefined : onAction}
          disabled={isInert || isBusy || disabled || !!disabledReason}
          title={!isInert ? disabledReason : undefined}
        >
          {isBusy ? BUSY_LABEL[action] : label}
        </Button>
      )}
    </article>
  );
};

export default DrivePlanCard;
