"use client";

import type { FC, ReactNode } from "react";
import { FolderSync } from "lucide-react";

import { Button } from "@/components/ui/button";
import ConfettiCanvas from "@/components/ui/ConfettiCanvas";
import Dialog from "@/components/ui/Dialog";
import PixelGridLoader from "@/components/ui/PixelGridLoader";
import { formatPlanStorage, type DrivePlan } from "@/lib/types/drive-plans";
import { cn } from "@/lib/utils";

/**
 * `browser` is the card rail's stand-in for `processing`: Stripe Checkout
 * runs in the user's browser, so the app cannot know whether they paid,
 * abandoned it, or closed the tab. A blocking "Processing…" there had no
 * way out. This stage says where to finish and can be dismissed; the intent
 * keeps polling while it is open, so a completed payment still flips to
 * `success` on its own.
 */
export type DrivePlanFlow =
  | { stage: "processing" | "browser" | "success"; plan: DrivePlan }
  | {
      stage: "error";
      plan: DrivePlan;
      message: string;
      /**
       * What "Try again" does, set where the failure is known: pay by card
       * again, write the plan change from the balance again, or only look
       * again for a write that was accepted.
       */
      retry: "card" | "balance" | "confirm";
    };

interface DrivePlanFlowDialogProps {
  flow: DrivePlanFlow | null;
  onContinue: () => void;
  onRetry: () => void;
  onBack: () => void;
  /** Dismisses the `browser` stage. The caller stops polling the intent. */
  onDismissBrowser: () => void;
}

const Status: FC<{
  tone: "primary" | "error";
  detail?: string;
}> = ({ tone, detail }) => (
  <div className="flex flex-col items-center gap-6 py-6">
    <PixelGridLoader tone={tone} />
    {detail ? (
      <p className="max-w-[420px] text-center text-body-03 text-drive-text-muted">
        {detail}
      </p>
    ) : null}
  </div>
);

const StorageGlyph: FC<{ bytes: number }> = ({ bytes }) => {
  const [amount, unit] = formatPlanStorage(bytes).split(" ");
  return (
    <span className="flex size-[38px] shrink-0 flex-col items-center justify-center rounded-lg bg-drive-surface leading-none">
      <span className="text-body-03 text-drive-accent-link">{amount}</span>
      <span className="text-[8px] font-semibold text-drive-accent-link">
        {unit}
      </span>
    </span>
  );
};

const Perk: FC<{
  icon: ReactNode;
  title: string;
  text: string;
  className?: string;
}> = ({ icon, title, text, className }) => (
  <div className={cn("flex items-center gap-3 px-4", className)}>
    {icon}
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <p className="text-body-04 text-drive-text-menu">{title}</p>
      <p className="text-body-04 text-drive-text-stat">{text}</p>
    </div>
  </div>
);

/** Closing is a no-op while the write is in flight. */
const noop = () => {};

/**
 * What the user sees from confirming a plan to having it. Processing cannot
 * be dismissed: the write is in flight and closing the card would only hide
 * that, not stop it. Success and error can.
 */
const DrivePlanFlowDialog: FC<DrivePlanFlowDialogProps> = ({
  flow,
  onContinue,
  onRetry,
  onBack,
  onDismissBrowser,
}) => {
  if (!flow) return null;

  if (flow.stage === "processing") {
    return (
      <Dialog
        open
        onClose={noop}
        onEscapeKeyDown={(event) => event.preventDefault()}
        header="center"
        title="Processing your plan"
        size="lg"
      >
        <Status tone="primary" />
      </Dialog>
    );
  }

  if (flow.stage === "browser") {
    return (
      <Dialog
        open
        onClose={onDismissBrowser}
        header="center"
        title="Finish your payment in the browser"
        size="lg"
        footer={
          <Button variant="plain" size="compact" onClick={onDismissBrowser}>
            Close
          </Button>
        }
      >
        <Status
          tone="primary"
          detail={`Stripe opened in your browser to complete the ${flow.plan.name} Plan checkout. Once the payment goes through, your subscription becomes active and shows up here automatically.`}
        />
      </Dialog>
    );
  }

  if (flow.stage === "error") {
    return (
      <Dialog
        open
        onClose={onBack}
        header="center"
        title="Something went wrong"
        size="lg"
        footer={
          <>
            <Button variant="plain" size="compact" onClick={onBack}>
              Back
            </Button>
            <Button
              variant="primary"
              size="compact"
              onClick={onRetry}
            >
              Try again
            </Button>
          </>
        }
      >
        <Status tone="error" detail={flow.message} />
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onContinue}
      header="center"
      eyebrow="You’re subscribed to"
      title={`${flow.plan.name} Plan`}
      size="lg"
      footer={
        <Button variant="primary" size="compact" onClick={onContinue}>
          Continue
        </Button>
      }
      className="relative"
    >
      <ConfettiCanvas className="pointer-events-none absolute inset-x-0 top-0 h-[55%] w-full" />
      <div className="relative flex flex-col overflow-hidden rounded-xl bg-drive-muted">
        <Perk
          className="border-b border-drive-border pb-3 pt-3"
          icon={<StorageGlyph bytes={flow.plan.storage_bytes} />}
          title="More space for what matters"
          text="Store without worrying about running out of space."
        />
        <Perk
          className="pb-3 pt-3"
          icon={
            <span className="flex size-[38px] shrink-0 items-center justify-center rounded-lg bg-drive-surface">
              <FolderSync className="size-4 text-drive-accent-link" />
            </span>
          }
          title="Access & Sync"
          text="Securely synced across your devices, files are always available."
        />
      </div>
    </Dialog>
  );
};

export default DrivePlanFlowDialog;
