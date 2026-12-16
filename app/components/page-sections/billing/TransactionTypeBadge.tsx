import { cva, type VariantProps } from "class-variance-authority";
import { CoinsIcon, TaoLogo } from "@/components/ui/icons";
import { CreditCard } from "lucide-react";
import { cn } from "@/lib/utils";

// A category, not a state: neutral on purpose, so the status pill beside it is
// the only thing in the row that means anything by its colour. Em-based
// geometry keeps the pill in step with the text when the window zooms out.
const badgeVariants = cva(
  "flex w-fit items-center gap-[0.4em] rounded-full border border-drive-border bg-drive-muted px-[0.6em] text-[10px] font-medium leading-[1.6] tracking-[-0.02em] text-drive-text-menu",
  {
    variants: {
      type: {
        card: "",
        tao: "",
        credits: "",
      },
    },
  },
);

interface Props extends VariantProps<typeof badgeVariants> {
  className?: string;
}

export const getData = (type: Props["type"]) => {
  switch (type) {
    case "card":
      return { Icon: CreditCard, label: "Card" };
    case "tao":
      return { Icon: TaoLogo, label: "TAO" };
    case "credits":
      return { Icon: CoinsIcon, label: "Account Balance" };
    default:
      return { Icon: CreditCard, label: "Credit" };
  }
};

const TransactionTypeBadge: React.FC<Props> = ({ type, className }) => {
  const { Icon, label } = getData(type);
  return (
    <div className={cn(badgeVariants({ type }), className)}>
      {/* 1em = 10px at 100% (was size-2.5); em keeps the icon in step with
          the zoom-clamped text, like the pill geometry above. */}
      <Icon className="size-[1em] shrink-0" />
      <span>{label}</span>
    </div>
  );
};

export default TransactionTypeBadge;
