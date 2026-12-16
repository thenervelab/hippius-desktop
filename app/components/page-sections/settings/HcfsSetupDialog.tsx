"use client";

import { useState } from "react";
import { AlertCircle, Eye, EyeOff, HelpCircle, OctagonAlert } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

import Dialog from "@/components/ui/Dialog";
import { Button, Input } from "@/components/ui";
import { HCFS_CONFIG } from "@/app/lib/config";
import { useMainWindowCaptureProtection } from "@/app/lib/hooks/useMainWindowCaptureProtection";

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
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  // A shown password stays out of screenshots and screen sharing.
  useMainWindowCaptureProtection(showPassword || showConfirmPassword);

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
      title="Setup Sync Encryption"
      layer="gate"
      description="Your files are encrypted on this device before they are uploaded. Choose a strong, memorable password to keep your data secure."
      footer={
        <>
          <Button
            type="button"
            variant="plain"
            size="compact"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="compact"
            onClick={handleSubmit}
            disabled={loading || !password || !confirmPassword}
            loading={loading}
          >
            {loading ? "Setting up..." : "Setup Sync"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          <span className="text-body-04 text-drive-text-muted">
            Encryption Password
          </span>
          <div className="relative">
            <Input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter a strong password"
              disabled={loading}
              autoComplete="new-password"
              autoCapitalize="off"
              spellCheck={false}
              className="w-full pr-10"
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={(e) => {
                e.preventDefault();
                setShowPassword((v) => !v);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-grey-50 hover:text-grey-30 dark:text-grey-dark-600 dark:hover:text-grey-dark-800 transition-colors"
            >
              {showPassword ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
          </div>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-body-04 text-drive-text-muted">
            Confirm Password
          </span>
          <div className="relative">
            <Input
              type={showConfirmPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm your password"
              disabled={loading}
              autoComplete="new-password"
              autoCapitalize="off"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSubmit();
                }
              }}
              className="w-full pr-10"
            />
            <button
              type="button"
              aria-label={showConfirmPassword ? "Hide password" : "Show password"}
              onClick={(e) => {
                e.preventDefault();
                setShowConfirmPassword((v) => !v);
              }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-grey-50 hover:text-grey-30 dark:text-grey-dark-600 dark:hover:text-grey-dark-800 transition-colors"
            >
              {showConfirmPassword ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
          </div>
        </label>

        {error && (
          <div className="flex items-center gap-2 text-error-70 dark:text-error-60 text-sm font-medium">
            <AlertCircle className="size-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => openUrl(ENCRYPTION_DOCS_URL)}
          className="self-start flex items-center gap-1.5 text-xs text-drive-accent-link hover:underline"
        >
          <HelpCircle className="size-3.5" />
          Learn how encryption works
        </button>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-1.5">
            <OctagonAlert className="size-4 text-[#feb101]" />
            <p className="text-body-03 text-drive-text">
              Important
            </p>
          </div>
          <p className="text-body-03 text-drive-text-muted">
            This password cannot be recovered. If you forget it, you will need
            your recovery seed or access key to restore access to your files.
          </p>
        </div>
      </div>
    </Dialog>
  );
}
