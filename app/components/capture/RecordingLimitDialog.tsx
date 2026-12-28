"use client";

import { useCallback } from "react";
import { useAtom } from "jotai";
import { useRouter } from "next/navigation";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { captureDialogAtom } from "@/app/lib/capture/captureFlow";
import { RECORDING_LIMIT_BODY, RECORDING_LIMIT_TITLE } from "@/app/lib/capture/recordingLimit";
import { BILLING_ROUTE, CAPTURES_ROUTE } from "@/app/lib/routes";

/**
 * A Record start refused because the free plan's recordings are used up
 * (Rust's `RECORDING_LIMIT_REACHED`, decided before anything recorded).
 * Shown in the main window for a start from the tray, a menu or the record
 * shortcut; the capture bar shows the same panel itself
 * (`capture-overlay/RecordingLimitPanel`). Upgrade goes to the plans, where
 * every upgrade prompt goes; Open Captures is where an older recording can
 * be deleted.
 */
export default function RecordingLimitDialog() {
  const [dialog, setDialog] = useAtom(captureDialogAtom);
  const router = useRouter();
  const open = dialog?.kind === "recordingLimit";
  const close = useCallback(() => setDialog(null), [setDialog]);
  const go = (route: string) => {
    close();
    router.push(route);
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={RECORDING_LIMIT_TITLE}
      description={RECORDING_LIMIT_BODY}
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={close}>
            Not now
          </Button>
          <Button variant="secondary" size="xs" onClick={() => go(CAPTURES_ROUTE)}>
            Open Captures
          </Button>
          <Button variant="primary" size="xs" onClick={() => go(BILLING_ROUTE)}>
            Upgrade
          </Button>
        </>
      }
    />
  );
}
