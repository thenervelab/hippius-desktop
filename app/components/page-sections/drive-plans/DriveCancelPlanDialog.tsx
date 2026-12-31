"use client";

import type { FC, ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import {
  NO_PLAN_READ_ONLY_DAYS,
  PLAN_ENDED_READ_ONLY_DAYS,
} from "@/components/page-sections/drive/service-status/driveStatusBannerState";
import { readOnlyDayAfter } from "@/components/page-sections/drive/service-status/readOnlyDate";
import { drivePlanLabel, formatPlanPrice, formatPlanStorage, type DrivePlan } from "@/lib/types/drive-plans";
import { trimSizeZeros } from "@/lib/utils/trimSizeZeros";

export interface DriveCancelPlanDialogProps {
  open: boolean;
  /** The plan being cancelled, as its card names it. */
  planName: string;
  /** The last paid day of a backend-billed plan; null for one that ends at once. */
  endsOn: string | null;
  /** The same day as the API sends it (ISO), to count the read-only day from. */
  periodEnd?: string | null;
  /** What the account falls back to; null when it has no free tier. */
  freePlan: DrivePlan | null;
  /** Bytes stored, null while unknown. Decides whether the warning shows. */
  usedBytes: number | null;
  /**
   * The same amount as the sidebar's storage card words it (Rust's
   * `usedDisplay`, decimal units), so this dialog and the card never quote
   * one account two numbers. Null while unknown.
   */
  usedDisplay: string | null;
  /** The smallest paid plan that holds what is stored, when Free does not. */
  fitPlan: DrivePlan | null;
  /** The plan can own shared drives and Free cannot. */
  losesSharedDrives: boolean;
  /** The cancel is under way. */
  busy: boolean;
  /** Another plan write is under way, so this one has to wait. */
  blocked?: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}

const Row: FC<{ label: string; children: ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3 text-[13px] leading-[18px]">
    <span className="text-drive-text-stat">{label}</span>
    <span className="min-w-0 truncate text-right text-drive-text-menu">{children}</span>
  </div>
);

/**
 * Cancel the plan, as Drive web asks it: when it ends and what the account
 * is on after, a warning when the files stored will not fit there, and how
 * to change one's mind. Keep is the first answer; Cancel plan is the red one.
 */
const DriveCancelPlanDialog: FC<DriveCancelPlanDialogProps> = ({
  open,
  planName,
  endsOn,
  periodEnd = null,
  freePlan,
  usedBytes,
  usedDisplay,
  fitPlan,
  losesSharedDrives,
  busy,
  blocked = false,
  onKeep,
  onConfirm,
}) => {
  const freeBytes = freePlan?.storage_bytes ?? 0;
  const freeSize = freePlan ? formatPlanStorage(freeBytes) : null;
  const over = freePlan !== null && typeof usedBytes === "number" && usedBytes > freeBytes;
  // The day the drive becomes read-only if it is still over the free
  // storage (or, with none, at all): a set window after the plan ends.
  const readOnlyOn = endsOn
    ? readOnlyDayAfter(periodEnd, freePlan ? PLAN_ENDED_READ_ONLY_DAYS : NO_PLAN_READ_ONLY_DAYS)
    : null;
  const filesKept = "Your files are not deleted.";
  const description = endsOn
    ? `${planName} stays active until ${endsOn} and is not renewed.`
    : `${planName} ends as soon as you confirm.`;

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onKeep();
      }}
      title={`Cancel ${planName}?`}
      header="band"
      size="panel"
      srDescription={description}
      footer={
        <>
          <Button type="button" variant="plain" size="xs" className="font-normal" onClick={onKeep} disabled={busy}>
            {`Keep ${planName}`}
          </Button>
          <Button
            type="button"
            variant="destructiveSolid"
            size="xs"
            className="font-normal"
            onClick={onConfirm}
            loading={busy}
            disabled={busy || blocked}
          >
            {busy ? "Cancelling…" : "Cancel plan"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 rounded-[10px] border border-drive-border bg-drive-method px-3 py-2.5">
          <Row label={endsOn ? `${planName} ends on` : `${planName} ends`}>{endsOn ?? "Now"}</Row>
          <Row label="Then you're on">
            {freePlan && freeSize ? `${drivePlanLabel(freePlan)} · ${freeSize}` : "No plan"}
          </Row>
        </div>
        {over || !freePlan ? (
          <div
            role="note"
            className="flex gap-2 rounded-[10px] border border-drive-warning/40 bg-drive-warning/10 px-3 py-2.5 text-[13px] leading-[17px] text-drive-text"
          >
            <AlertTriangle aria-hidden className="mt-px size-4 shrink-0 text-drive-warning" />
            <div className="flex min-w-0 flex-col gap-1">
              {freePlan && freeSize && typeof usedBytes === "number" ? (
                <>
                  <p className="font-medium">
                    {usedDisplay
                      ? `You store ${trimSizeZeros(usedDisplay)}. ${drivePlanLabel(freePlan)} has ${freeSize}.`
                      : `${drivePlanLabel(freePlan)} has ${freeSize}.`}
                  </p>
                  <p>{`${endsOn ? `From ${endsOn}, uploads` : "Uploads"} pause until you're under ${freeSize}.`}</p>
                  <p>
                    {/* The plan-ended rule every app states: a set window
                        after the end, the drive becomes read-only until there
                        is room or a plan, and nothing is deleted. */}
                    {fitPlan
                      ? `If you're still over ${freeSize}, your Drive moves to ${drivePlanLabel(fitPlan)} (${formatPlanPrice(fitPlan)} a month), the smallest plan that fits, paid from your Account Balance. If it can't be paid, your drive becomes read-only ${readOnlyOn ? `on ${readOnlyOn}` : `${PLAN_ENDED_READ_ONLY_DAYS} days after the plan ends`} until you free up space or pick a plan. ${filesKept}`
                      : `${readOnlyOn ? `On ${readOnlyOn}` : `${PLAN_ENDED_READ_ONLY_DAYS} days after the plan ends`}, if you're still over ${freeSize}, your drive becomes read-only until you free up space or pick a plan. ${filesKept}`}
                  </p>
                </>
              ) : (
                <p>
                  {`This account has no free storage, so uploads stop when the plan ends. ${
                    readOnlyOn
                      ? `On ${readOnlyOn} your drive becomes read-only`
                      : `${NO_PLAN_READ_ONLY_DAYS} days after the plan ends, your drive becomes read-only`
                  } until you subscribe again. ${filesKept}`}
                </p>
              )}
            </div>
          </div>
        ) : null}
        {losesSharedDrives ? (
          <p className="text-[13px] leading-[17px] text-drive-text">
            Shared drives you own keep everyone in them, but you can&apos;t invite anyone new.
          </p>
        ) : null}
        <p className="text-[13px] leading-[17px] text-drive-text-stat">
          {endsOn ? `You can resume ${planName} any time before ${endsOn} and nothing changes.` : "You can subscribe again at any time."}
        </p>
      </div>
    </Dialog>
  );
};

export default DriveCancelPlanDialog;
