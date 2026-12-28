"use client";

import { useEffect, useState, type FC, type ReactNode } from "react";
import { CreditCard } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";
import { useDriveSubscription } from "@/lib/hooks/api/useDriveSubscription";
import { useInvokeMutation } from "@/lib/hooks/api/useInvokeMutation";
import { useInvokeQuery } from "@/lib/hooks/api/useInvokeQuery";
import { cn } from "@/lib/utils";

import { STORAGE_PLAN_CARD, STORAGE_PLAN_NOTE, paysByCard } from "./storagePlan";
import { useStripePages } from "./useStripePages";

/** What goes on the invoices. Every field is "" when not given. */
export interface BillingProfile {
  company_name: string;
  address_line1: string;
  address_line2: string;
  city: string;
  postal_code: string;
  region: string;
  country: string;
  tax_id: string;
  billing_email: string;
  updated_at?: string | null;
}
type Field = Exclude<keyof BillingProfile, "updated_at">;

const FIELDS: { name: Field; label: string; wide?: boolean; placeholder?: string; autoComplete: string }[] = [
  { name: "company_name", label: "Company name", wide: true, autoComplete: "organization" },
  { name: "address_line1", label: "Address line 1", wide: true, autoComplete: "address-line1" },
  { name: "address_line2", label: "Address line 2", wide: true, autoComplete: "address-line2" },
  { name: "city", label: "City", autoComplete: "address-level2" },
  { name: "postal_code", label: "Postal code", autoComplete: "postal-code" },
  { name: "region", label: "State / region", autoComplete: "address-level1" },
  { name: "country", label: "Country code", placeholder: "e.g. DE", autoComplete: "country" },
  { name: "tax_id", label: "Tax ID / VAT number", placeholder: "e.g. DE123456789", autoComplete: "off" },
  { name: "billing_email", label: "Billing email", wide: true, placeholder: "Your account email", autoComplete: "email" },
];

export const PROFILE_QUERY_KEY = "billing-profile";
export const SAVE_FAILED = "Could not save your invoice details. Try again.";

/** "Street 1, 10115 Berlin, DE", or null when nothing is given. */
export function profileAddress(p: BillingProfile): string | null {
  const cityLine = [p.city, p.postal_code].filter(Boolean).join(" ");
  const parts = [p.address_line1, p.address_line2, cityLine, p.region, p.country].map((s) => (s ?? "").trim()).filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

const Row: FC<{ label: string; value: string | null }> = ({ label, value }) => (
  <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] gap-3 border-t border-drive-border py-2.5 first:border-t-0">
    <dt className="text-[13px] leading-[17px] text-drive-text-stat">{label}</dt>
    <dd className={cn("min-w-0 break-words text-[13px] font-medium leading-[17px]", value ? "text-drive-text-menu" : "text-drive-text-stat/60")}>
      {value ?? "Not added"}
    </dd>
  </div>
);

const Card: FC<{ title: string; action?: ReactNode; children: ReactNode }> = ({ title, action, children }) => (
  <section aria-label={title} className={cn(STORAGE_PLAN_CARD, "flex min-w-0 flex-col gap-3 rounded-[10px] p-4")}>
    <div className={cn("flex items-center justify-between gap-3", action && "min-h-[29px]")}>
      <h3 className="text-body-03 text-drive-text-menu">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

/** The form for what invoices carry. Rust trims, bounds and checks each field. */
export const InvoiceDetailsDialog: FC<{ open: boolean; profile: BillingProfile; onClose: () => void }> = ({ open, profile, onClose }) => {
  const [draft, setDraft] = useState<BillingProfile>(profile);
  const [error, setError] = useState<string | null>(null);
  const saveProfile = useInvokeMutation<BillingProfile, BillingProfile>({
    command: "update_billing_profile",
    params: (accountId, value) => ({ accountId, profile: value }),
    invalidateKeys: [[PROFILE_QUERY_KEY]],
  });
  useEffect(() => {
    if (open) {
      setDraft(profile);
      setError(null);
    }
  }, [open, profile]);
  const busy = saveProfile.isPending;
  const submit = () => {
    setError(null);
    saveProfile.mutate(draft, {
      onSuccess: () => {
        toast.success("Invoice details saved. Invoices from now on carry them.");
        onClose();
      },
      onError: (e) => {
        const kind = (e as unknown as { kind?: string }).kind;
        setError(kind === "Validation" && e.message ? e.message : SAVE_FAILED);
      },
    });
  };

  return (
    <Dialog
      open={open}
      onClose={() => !busy && onClose()}
      title="Invoice details"
      header="band"
      size="lg"
      footer={
        <>
          <Button type="button" variant="plain" size="xs" className="font-normal" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" variant="primary" size="xs" className="font-normal" onClick={submit} loading={busy} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {FIELDS.map((field) => (
          <label key={field.name} className={cn("flex flex-col gap-1", field.wide && "sm:col-span-2")}>
            <span className="text-[13px] font-medium leading-[17px] text-drive-text-menu">{field.label}</span>
            <input
              name={field.name}
              autoComplete={field.autoComplete}
              placeholder={field.placeholder}
              value={draft[field.name] ?? ""}
              onChange={(event) => setDraft((d) => ({ ...d, [field.name]: event.target.value }))}
              className="h-9 w-full rounded-lg border border-drive-border bg-drive-surface px-2.5 text-body-03 font-normal text-drive-text-menu outline-none placeholder:text-drive-text-subtle focus:border-drive-accent"
            />
          </label>
        ))}
        {error ? (
          <p role="alert" className="text-[13px] leading-[17px] text-drive-danger sm:col-span-2">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
};

/**
 * Billing details, the third tab under the plans, as Drive web draws it: the
 * card on file beside what the invoices carry. The card is changed on
 * Stripe's billing page, which holds it.
 */
const BillingDetails: FC = () => {
  const { data: subscription } = useDriveSubscription();
  const profile = useInvokeQuery<BillingProfile>({
    command: "get_billing_profile",
    queryKey: (addr) => [PROFILE_QUERY_KEY, addr],
  });
  const stripe = useStripePages();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (stripe.error) toast.error(stripe.error);
  }, [stripe.error]);

  const card = paysByCard(subscription) ? subscription?.card?.saved : null;
  const brand = card?.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : "Card";

  return (
    <div className="grid grid-cols-1 gap-4 border-t border-drive-border p-4 @3xl:grid-cols-2">
      <Card title="Payment method">
        {card?.last4 ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-drive-border bg-drive-method p-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-drive-border bg-drive-surface text-drive-text-menu">
              <CreditCard aria-hidden className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body-03 text-drive-text-menu">{`${brand} •••• ${card.last4}`}</span>
              {card.exp ? <span className="text-[12.5px] leading-4 text-drive-text-stat">{`Expires ${card.exp}`}</span> : null}
            </span>
            <Button
              type="button"
              variant="plain"
              size="xs"
              className="font-normal"
              onClick={() => void stripe.manage()}
              loading={stripe.isOpeningPortal}
              disabled={stripe.isOpeningPortal}
            >
              Replace card
            </Button>
          </div>
        ) : (
          <p className="rounded-[10px] border border-dashed border-drive-border px-3 py-2.5 text-body-03 font-normal text-drive-text-stat">
            No card saved. A card is saved when you pay for a plan by card.
          </p>
        )}
        <p className={STORAGE_PLAN_NOTE}>Used for card plans, top ups and auto top up. Cards are stored by Stripe, not Hippius.</p>
      </Card>
      <Card
        title="Billing information"
        action={
          profile.data ? (
            <Button type="button" variant="plain" size="xs" className="font-normal" onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null
        }
      >
        {profile.isError && !profile.data ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-03 text-drive-text-muted">Couldn&apos;t load your billing details</p>
            <Button variant="secondary" size="xs" onClick={() => void profile.refetch()} disabled={profile.isFetching}>
              Try again
            </Button>
          </div>
        ) : !profile.data ? (
          <div className="flex flex-col gap-3" aria-label="Loading billing details">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-4 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
            ))}
          </div>
        ) : (
          <dl className="flex flex-col">
            <Row label="Billing email" value={profile.data.billing_email || "Your account email"} />
            <Row label="Company" value={profile.data.company_name || null} />
            <Row label="Address" value={profileAddress(profile.data)} />
            <Row label="Tax ID" value={profile.data.tax_id || null} />
          </dl>
        )}
      </Card>
      {profile.data ? <InvoiceDetailsDialog open={editing} profile={profile.data} onClose={() => setEditing(false)} /> : null}
    </div>
  );
};

export default BillingDetails;
