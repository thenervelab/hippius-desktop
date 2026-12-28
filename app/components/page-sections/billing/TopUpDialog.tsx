"use client";

import { useMemo, useRef, useState, type FC } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { DRIVE_BILLING_URL } from "@/app/lib/driveOrigin";
import { openLinkByKey } from "@/app/lib/utils/links";
import { useUserCredits } from "@/lib/hooks/api/useUserCredits";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";
import { userFacingErrorOr } from "@/lib/utils/errorUtils";

import { AutoTopUpBody } from "./AutoTopUpDialog";

type Rail = "card" | "btc" | "usdc" | "tao" | "native";

/** The methods, by the short names Drive web gives them. */
const RAILS: { value: Rail; label: string }[] = [
  { value: "card", label: "Card" },
  { value: "btc", label: "BTC" },
  { value: "usdc", label: "USDC" },
  { value: "tao", label: "TAO" },
  { value: "native", label: "hAlpha" },
];

const RAIL_NAME: Record<Exclude<Rail, "card">, string> = {
  btc: "Bitcoin",
  usdc: "USDC",
  tao: "TAO",
  native: "hAlpha",
};

/** Stripe's floor and ceiling, for the hint under the field. Rust decides. */
const MIN_USD = 10;
const MAX_USD = 10_000;
const QUICK_PICKS = [10, 25, 50, 100] as const;
const CUSTOM = "custom";
export const CARD_TOP_UP_FAILED = "Could not open Stripe for the payment. Try again.";

const LABEL = "text-[13px] font-medium leading-[17px] text-drive-text-menu";
const NOTE = "text-[13px] leading-[17px] text-drive-text-stat";

/**
 * The message to show for a refused top up: Rust's own sentence for an
 * amount it refused or a payment page it could not verify, else ours.
 */
function topUpError(e: unknown): string {
  const kind = (e as { kind?: unknown } | null)?.kind;
  const message = (e as { message?: unknown } | null)?.message;
  if (kind === "Validation" && typeof message === "string" && message.trim()) return message;
  return userFacingErrorOr(e, CARD_TOP_UP_FAILED);
}

/**
 * Buy credits by card, once: the amount (quick picks or any amount), the
 * balance it leaves, and Pay, which opens Stripe Checkout in the browser.
 * Rust checks the amount and the payment page before anything opens.
 */
export const CardOnce: FC<{ onDone: () => void; initialAmountUsd?: number }> = ({ onDone, initialAmountUsd }) => {
  const { polkadotAddress } = useWalletAuth();
  const { data: credits } = useUserCredits();
  const needed =
    initialAmountUsd === undefined ? null : Math.min(MAX_USD, Math.max(MIN_USD, Math.ceil(initialAmountUsd)));
  const picks = needed === null ? [...QUICK_PICKS] : [needed, ...QUICK_PICKS.filter((p) => p > needed)].slice(0, 4);
  const [value, setValue] = useState(needed === null ? "25" : String(needed));
  const [custom, setCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const amount = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(amount);
  const below = valid && amount < MIN_USD;
  const above = valid && amount > MAX_USD;
  const payable = valid && !below && !above ? Math.round(amount * 100) / 100 : null;
  // Display only: what the balance reads once this lands, in whole cents.
  const after = useMemo(() => {
    if (!credits || payable === null) return null;
    return formatBalanceUsd(credits.planck + BigInt(Math.round(payable * 100)) * 10n ** 16n);
  }, [credits, payable]);
  const selected = custom ? CUSTOM : picks.includes(amount) ? String(amount) : null;

  const pay = async () => {
    if (payable === null || busy || !polkadotAddress) return;
    setBusy(true);
    setError(null);
    try {
      const out = await invoke<{ checkout_url?: string }>("start_card_top_up", {
        accountId: polkadotAddress,
        amount: value.trim(),
        returnTo: DRIVE_BILLING_URL,
      });
      if (!out?.checkout_url) throw new Error("no checkout link");
      await openUrl(out.checkout_url);
      toast.success("Finish the payment in your browser. Your balance updates once Stripe confirms it.");
      onDone();
    } catch (e) {
      setError(topUpError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <p className={LABEL}>Amount</p>
        <SegmentedControl
          ariaLabel="Quick amounts"
          options={[...picks.map((p) => ({ value: String(p), label: `$${p}` })), { value: CUSTOM, label: "Custom" }]}
          value={selected}
          onChange={(next) => {
            if (next === CUSTOM) {
              setCustom(true);
              requestAnimationFrame(() => inputRef.current?.focus());
              return;
            }
            setCustom(false);
            setValue(next);
          }}
          fitLabels
        />
        {custom ? (
          <label className="flex h-9 items-center gap-1 rounded-lg border border-drive-border bg-drive-surface px-3 focus-within:border-drive-accent">
            <span aria-hidden className="text-body-03 text-drive-text-stat">$</span>
            <input
              ref={inputRef}
              aria-label="Amount in dollars"
              inputMode="decimal"
              value={value}
              onChange={(event) => setValue(event.target.value.replace(/[^0-9.]/g, ""))}
              className="min-w-0 flex-1 bg-transparent text-body-03 text-drive-text outline-none"
            />
          </label>
        ) : null}
        {below || above ? (
          <p role="alert" className="text-[13px] leading-[17px] text-drive-danger">
            {below ? `Paying by card starts at $${MIN_USD}.` : `The most you can add in one payment is $${MAX_USD.toLocaleString("en-US")}.`}
          </p>
        ) : null}
      </div>

      {after ? (
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-drive-border bg-drive-method px-3 py-2.5 text-[13px] leading-[18px]">
          <span className="text-drive-text-stat">Balance after</span>
          <span className="font-semibold tabular-nums text-drive-text-menu">{after}</span>
        </div>
      ) : null}

      <p className={NOTE}>Card payments run on Stripe, in your browser. Your balance updates when it&apos;s done.</p>

      {error ? (
        <p role="alert" className="text-[13px] leading-[17px] text-drive-danger">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="plain" size="xs" className="font-normal" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="primary"
          size="xs"
          className="font-normal"
          disabled={payable === null || busy}
          loading={busy}
          onClick={() => void pay()}
        >
          {busy ? "Opening Stripe…" : payable === null ? "Pay" : `Pay $${payable.toFixed(2)}`}
        </Button>
      </div>
    </div>
  );
};

/**
 * A crypto rail: its wallet connects in the browser, so the desktop sends
 * the person to Drive web's Top up for it.
 */
const InBrowser: FC<{ rail: Exclude<Rail, "card">; onDone: () => void }> = ({ rail, onDone }) => (
  <div className="flex flex-col gap-3">
    <p className={NOTE}>
      {`Paying with ${RAIL_NAME[rail]} connects your wallet, so it opens on drive.hippius.com in your browser. Your balance here updates when the payment lands.`}
    </p>
    <div className="flex justify-end gap-2">
      <Button type="button" variant="plain" size="xs" className="font-normal" onClick={onDone}>
        Cancel
      </Button>
      <Button
        type="button"
        variant="primary"
        size="xs"
        className="font-normal"
        onClick={() => {
          void openLinkByKey("CREDITS");
          onDone();
        }}
      >
        Continue in browser
        <ExternalLink aria-hidden className="ml-1 size-3.5" />
      </Button>
    </div>
  </div>
);

/**
 * Top up, as Drive web draws it: the method (Card, BTC, USDC, TAO, hAlpha),
 * then for a card one time or monthly. A card payment is started here and
 * finished on Stripe in the browser; the crypto rails open Drive web.
 */
const TopUpDialog: FC<{ open: boolean; onClose: () => void; initialAmountUsd?: number }> = ({
  open,
  onClose,
  initialAmountUsd,
}) => {
  const [rail, setRail] = useState<Rail>("card");
  const [mode, setMode] = useState<"once" | "auto">("once");

  return (
    <Dialog open={open} onClose={onClose} title="Top up" header="band" size="panel" className="sm:max-w-[496px]">
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <p className={LABEL}>Method</p>
          <SegmentedControl tabs ariaLabel="Method" options={RAILS} value={rail} onChange={setRail} fitLabels />
        </div>
        {rail === "card" ? (
          <>
            <div className="flex flex-col gap-1.5">
              <p className={LABEL}>Frequency</p>
              <SegmentedControl
                tabs
                ariaLabel="Frequency"
                options={[
                  { value: "once", label: "One time" },
                  { value: "auto", label: "Monthly" },
                ]}
                value={mode}
                onChange={setMode}
                fitLabels
              />
            </div>
            {mode === "once" ? (
              <CardOnce onDone={onClose} initialAmountUsd={initialAmountUsd} />
            ) : (
              <AutoTopUpBody onClose={onClose} />
            )}
          </>
        ) : (
          <InBrowser rail={rail} onDone={onClose} />
        )}
      </div>
    </Dialog>
  );
};

export default TopUpDialog;
