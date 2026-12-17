"use client";

import { useState } from "react";
import { Check, Copy, Eye, EyeOff, KeyRound } from "lucide-react";
import { toast } from "sonner";

import IconButton from "@/components/ui/IconButton";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { SettingGroup, SettingNote, SettingRow } from "./SettingRow";

/** The first and last eight characters, dots between. */
function maskToken(token: string): string {
  if (!token) return "";
  const visibleStart = token.slice(0, 8);
  const visibleEnd = token.slice(-8);
  const maskedMiddle = "•".repeat(Math.min(token.length - 16, 40));
  return `${visibleStart}${maskedMiddle}${visibleEnd}`;
}

/**
 * One way to use the token: masked until Show, and copied whole either way.
 * Each row has its own Show, so revealing one leaves the other masked.
 */
function TokenRow({
  token,
  prefix = "",
  title,
  description,
  copiedToast,
  copyFailedToast,
  settingId,
}: {
  token: string;
  /** In the Settings search. */
  settingId?: string;
  /** What comes before the token, shown and copied with it. */
  prefix?: string;
  title: string;
  description: string;
  copiedToast: string;
  copyFailedToast: string;
}) {
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${prefix}${token}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success(copiedToast);
    } catch (err) {
      console.error("Failed to copy:", err);
      toast.error(copyFailedToast);
    }
  };

  return (
    <SettingRow
      group
      settingId={settingId}
      title={title}
      description={description}
      below={
        <p className="mt-1 break-all font-mono text-body-04 text-drive-text">
          {prefix}
          {show ? token : maskToken(token)}
        </p>
      }
      control={
        <>
          <IconButton label={show ? "Hide token" : "Show token"} onClick={() => setShow((shown) => !shown)}>
            {show ? <EyeOff strokeWidth={1.5} /> : <Eye strokeWidth={1.5} />}
          </IconButton>
          <IconButton label="Copy to clipboard" onClick={() => void copy()}>
            {copied ? <Check className="text-drive-success" strokeWidth={1.5} /> : <Copy strokeWidth={1.5} />}
          </IconButton>
        </>
      }
    />
  );
}

/** API Token: the token itself, and the header that carries it in a request. */
export default function ApiTokenSection() {
  const { oauthSession } = useWalletAuth();
  const token = oauthSession?.token || "";

  return (
    <SettingGroup label="Your token" icon={<KeyRound />}>
      {token ? (
        <>
          <TokenRow
            token={token}
            settingId="api-token"
            title="API token"
            description="Full access to your account. Treat it like a password and never share it."
            copiedToast="Token copied to clipboard!"
            copyFailedToast="Failed to copy token"
          />
          <TokenRow
            token={token}
            prefix="Authorization: Token "
            title="Authorization header"
            description="Add this header to your API requests."
            copiedToast="Authorization header copied to clipboard!"
            copyFailedToast="Failed to copy header"
          />
        </>
      ) : (
        <SettingNote>No authentication token available. Please log in to view your API token.</SettingNote>
      )}
    </SettingGroup>
  );
}
