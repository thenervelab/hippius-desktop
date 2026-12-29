"use client";

import React, { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowUpRight, Check, Copy, UserRound } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { openAppLink } from "@/app/lib/utils/links";
import { truncateAddress } from "@/components/dashboard-title-wrapper/accountIdentity";
import { SettingGroup, SettingRow } from "./SettingRow";

/** The account's page on the Hipstats explorer. */
export function hipstatsAccountUrl(address: string): string {
  return `https://hipstats.com/accounts/${address}`;
}

/**
 * Security, Account: the account's address, with Copy and a link to it on
 * Hipstats, as the Drive web app has it in its Settings. It used to be in
 * the account menu, where people took it for a deposit address. It is an
 * identifier, not a place to send tokens.
 */
const AccountAddressSetting: React.FC = () => {
  const { oauthSession, polkadotAddress } = useWalletAuth();
  const address = oauthSession?.substrateAddress || polkadotAddress || null;
  const [copied, setCopied] = useState(false);
  const resetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (resetRef.current) clearTimeout(resetRef.current);
    },
    [],
  );

  if (!address) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      if (resetRef.current) clearTimeout(resetRef.current);
      resetRef.current = setTimeout(() => setCopied(false), 2000);
      toast.success("Address copied");
    } catch {
      toast.error("Couldn't copy the address.");
    }
  };

  return (
    <SettingGroup label="Account" icon={<UserRound />}>
      <SettingRow
        settingId="account-address"
        title="Account address"
        description={
          <span className="font-mono" title={address}>
            <span aria-hidden>{truncateAddress(address)}</span>
            <span className="sr-only">{address}</span>
          </span>
        }
        control={
          <>
            <Button type="button" variant="secondary" size="xs" onClick={() => void copy()}>
              {copied ? <Check aria-hidden className="size-3.5" /> : <Copy aria-hidden className="size-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => void openAppLink(hipstatsAccountUrl(address))}
            >
              View on Hipstats
              <ArrowUpRight aria-hidden className="size-3.5" />
            </Button>
          </>
        }
      />
    </SettingGroup>
  );
};

export default AccountAddressSetting;
