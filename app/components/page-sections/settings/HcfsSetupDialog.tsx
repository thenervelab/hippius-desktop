"use client";

import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui";
import { PasswordField } from "@/components/recovery/_shared";
import { HCFS_CONFIG } from "@/app/lib/config";

const ENCRYPTION_DOCS_URL =
  "https://docs.hippius.com/use/desktop/file-system#encryption";

interface HcfsSetupDialogProps {
  open: boolean;
  onClose: () => void;
  onComplete: (result: { serverUrl: string; password: string }) => void;
  loading?: boolean;
}

/**
 * Asks for the drive password once. Mounted only while it is open, so nothing
 * that was typed, nor that it was shown, is kept after it closes.
 */
export function HcfsSetupDialog({ open, ...props }: HcfsSetupDialogProps) {
  return open ? <OpenHcfsSetupDialog {...props} /> : null;
}

function OpenHcfsSetupDialog({
  onClose,
  onComplete,
  loading = false,
}: Omit<HcfsSetupDialogProps, "open">) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = () => {
    setError("");

    if (!password) {
      setError("Password is required");
      return;
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    onComplete({ serverUrl: HCFS_CONFIG.defaultServerUrl, password });
  };

  const handleClose = () => {
    if (loading) return;
    onClose();
  };

  return (
    <Dialog
      open
      onClose={handleClose}
      title="Set up sync"
      layer="gate"
      description="Your files are encrypted on this computer before they are uploaded. Choose the password that protects them."
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="xs"
            onClick={handleSubmit}
            disabled={loading || !password || !confirmPassword}
            loading={loading}
          >
            {loading ? "Setting up..." : "Set up sync"}
          </Button>
        </>
      }
    >
      <PasswordField
        label="Password"
        placeholder="At least 8 characters"
        value={password}
        onChange={setPassword}
        readOnly={loading}
      />
      <PasswordField
        label="Confirm password"
        placeholder="The same password again"
        value={confirmPassword}
        onChange={setConfirmPassword}
        onSubmit={handleSubmit}
        errorMessage={error || undefined}
        readOnly={loading}
      />
      <p className="text-body-04 text-drive-text-muted">
        We can&apos;t recover this password. If you forget it, you need your
        recovery seed or access key to open your files.{" "}
        <button
          type="button"
          onClick={() => openUrl(ENCRYPTION_DOCS_URL)}
          className="text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none"
        >
          How encryption works
        </button>
      </p>
    </Dialog>
  );
}
