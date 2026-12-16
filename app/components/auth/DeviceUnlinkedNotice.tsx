"use client";

// Shown on the sign-in screen after Rust signed the account out because this
// computer was unlinked from another device. One button: there is nothing to
// decide, only something to know.

import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import {
  deviceUnlinkedNoticeAtom,
  forgetDeviceUnlinkedNotice,
  storedDeviceUnlinkedNotice,
} from "@/app/lib/global-atoms/deviceUnlinkedAtoms";

export const DEVICE_UNLINKED_TITLE = "This computer was unlinked";
export const DEVICE_UNLINKED_BODY =
  "It was removed from your account on another device. Sign in again to link it back. Everything it uploaded stays in your drive.";

export default function DeviceUnlinkedNotice() {
  const flagged = useAtomValue(deviceUnlinkedNoticeAtom);
  // Read after mount: storage is not there during the static prerender, and
  // reading it in render would make the two disagree.
  const [stored, setStored] = useState(false);
  useEffect(() => {
    setStored(storedDeviceUnlinkedNotice());
  }, []);

  const close = () => {
    forgetDeviceUnlinkedNotice();
    setStored(false);
  };

  return (
    <Dialog
      open={flagged || stored}
      onClose={close}
      layer="gate"
      title={DEVICE_UNLINKED_TITLE}
      description={DEVICE_UNLINKED_BODY}
      footer={
        <Button type="button" variant="primary" size="compact" onClick={close}>
          OK
        </Button>
      }
    />
  );
}
