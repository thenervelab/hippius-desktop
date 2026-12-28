import { useInvokeMutation } from "./useInvokeMutation";
import { useInvokeQuery } from "./useInvokeQuery";
import { DRIVE_SUBSCRIPTION_QUERY_KEY } from "./useDriveSubscription";
import type { DriveFunding } from "@/lib/types/drive-plans";

/**
 * Switching how a Drive plan is paid, in two steps (Rust:
 * `billing/payment_switch.rs`). Step 1 cancels the plan held; step 2
 * subscribes again the other way once it has ended. Rust keeps the switch
 * and says where it stands; these hooks only carry it.
 */

export const DRIVE_PAYMENT_SWITCH_QUERY_KEY = "drive-payment-switch";

/** A switch whose step 1 the API accepted, as Rust keeps it. */
export interface DrivePaymentSwitch {
  to: DriveFunding;
  plan: string;
  planName: string;
  endsAt: string | null;
  endsNow: boolean;
  startedAt: number;
  sawEnded: boolean;
  subscribing: boolean;
}

/** Where a switch stands. */
export type DrivePaymentSwitchStage =
  | { kind: "none" }
  | { kind: "stale" }
  | { kind: "waiting"; endsAt: string | null; due: boolean }
  | { kind: "ending" }
  | { kind: "ended" }
  | { kind: "done"; funding: DriveFunding };

export interface DrivePaymentSwitchView {
  switch: DrivePaymentSwitch | null;
  stage: DrivePaymentSwitchStage;
}

const INVALIDATE = [[DRIVE_PAYMENT_SWITCH_QUERY_KEY], [DRIVE_SUBSCRIPTION_QUERY_KEY]];

/**
 * The switch under way, if any, and where it stands. A read only: Rust
 * writes nothing here, so the page clears a `done` or `stale` switch itself.
 */
export function useDrivePaymentSwitch(options?: { refetchInterval?: number | false }) {
  return useInvokeQuery<DrivePaymentSwitchView>({
    command: "get_drive_payment_switch",
    queryKey: (addr) => [DRIVE_PAYMENT_SWITCH_QUERY_KEY, addr],
    options: {
      refetchInterval: options?.refetchInterval ?? false,
      // Step 2 by card is finished in the browser.
      refetchOnWindowFocus: true,
    },
  });
}

/** Step 1: cancel the plan held, to subscribe again paid with `to`. */
export function useStartDrivePaymentSwitch() {
  return useInvokeMutation<DrivePaymentSwitchView, DriveFunding>({
    command: "start_drive_payment_switch",
    params: (accountId, to) => ({ accountId, to }),
    invalidateKeys: INVALIDATE,
  });
}

/** Step 2 was started from the banner. */
export function useMarkDrivePaymentSwitchSubscribing() {
  return useInvokeMutation<void, void>({
    command: "mark_drive_payment_switch_subscribing",
  });
}

/** Forget the switch: undone, or dropped with Not now. */
export function useClearDrivePaymentSwitch() {
  return useInvokeMutation<void, void>({
    command: "clear_drive_payment_switch",
    invalidateKeys: [[DRIVE_PAYMENT_SWITCH_QUERY_KEY]],
  });
}
