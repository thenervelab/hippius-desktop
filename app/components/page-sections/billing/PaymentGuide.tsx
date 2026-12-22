import InfoTooltip from "@/components/ui/info-tooltip";

import { BILLING_DOCS_URL } from "./billingDocs";

/**
 * The two ways to pay for a plan, behind an icon beside the plans.
 *
 * Both are laid out because the choice is not obvious from the page: the plan
 * cards show a price, and nothing on them explains that the account balance
 * is an alternative to a card. The balance route does not name the checkout's
 * tile, so the guide stays true whatever that tile is called. The default
 * 260px is sized for one sentence; three short blocks need the extra room or
 * every line wraps twice.
 */
export default function PaymentGuide() {
  return (
    <InfoTooltip
      ariaLabel="Ways to pay for a plan"
      align="start"
      className="size-5"
      contentClassName="max-w-[320px]"
      learnMoreUrl={BILLING_DOCS_URL}
    >
      <span className="mb-1 block font-semibold text-grey-10 dark:text-white">
        Two ways to pay for a storage plan
      </span>
      <span className="mb-1 block">
        <span className="font-semibold">By card:</span> pick a plan, choose
        Card, and Stripe opens in your browser. Your card then funds each
        renewal.
      </span>
      <span className="block">
        <span className="font-semibold">From your account balance:</span> top
        up your balance first, then pick a plan and pay from it. Renewals come
        out of your balance in dollars, so keep it topped up.
      </span>
    </InfoTooltip>
  );
}
