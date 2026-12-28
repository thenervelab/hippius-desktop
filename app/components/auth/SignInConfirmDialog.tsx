"use client";

import { useRef } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

interface SignInConfirmDialogProps {
  /** How Rust names the account: email, else name, else short address. */
  account: string;
  onSignIn: () => Promise<void>;
  onCancel: () => void;
}

/**
 * "Sign in as <account>?" before a sign-in replaces the account on this
 * computer. Rust decides when it is needed (`complete_oauth_flow` answers
 * `confirmAccount`); this only asks.
 *
 * `ConfirmDialog` closes itself through `onOpenChange(false)` after its
 * confirm handler too, the same call the Cancel button, Escape and the X
 * make, so the ref keeps a confirmed sign-in from also being cancelled.
 */
export default function SignInConfirmDialog({
  account,
  onSignIn,
  onCancel,
}: SignInConfirmDialogProps) {
  const confirmed = useRef(false);

  return (
    <ConfirmDialog
      open
      variant="info"
      title={`Sign in as ${account}?`}
      description={null}
      confirmText="Sign in"
      cancelText="Cancel"
      onConfirm={async () => {
        confirmed.current = true;
        await onSignIn();
      }}
      onOpenChange={(open) => {
        if (!open && !confirmed.current) onCancel();
      }}
    />
  );
}
