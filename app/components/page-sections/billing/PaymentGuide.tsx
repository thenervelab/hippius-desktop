import InfoTooltip from "@/components/ui/info-tooltip";

import { BILLING_DOCS_URL } from "./billingDocs";

/** The two ways to pay for a plan, behind an icon beside the plans. */
export default function PaymentGuide() {
  return (
    <InfoTooltip
      ariaLabel="Ways to pay for a plan"
      align="start"
      learnMoreUrl={BILLING_DOCS_URL}
      className="size-5 border-transparent bg-transparent shadow-none"
      contentClassName="max-w-[320px]"
    >
      <span className="mb-1 block text-drive-text">Two ways to pay for a plan</span>
      <span className="mb-1 block">
        <span className="text-drive-text">Card:</span> pick a plan, choose Card, and Stripe opens in your browser.
        Your card then funds each renewal.
      </span>
      <span className="block">
        <span className="text-drive-text">Account Balance:</span> top up your balance first, then pick a plan and pay
        from it. Renewals come out of your balance, so keep it topped up.
      </span>
    </InfoTooltip>
  );
}
