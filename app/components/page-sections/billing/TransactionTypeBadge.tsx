import { cva, type VariantProps } from "class-variance-authority";
import { CoinsIcon, TaoLogo } from "@/components/ui/icons";
import { CreditCard } from "lucide-react";
import { cn } from "@/lib/utils";

// A category, not a state: neutral on purpose, so the status pill beside it is
// the only thing in the row that means anything by its colour. The
// same pill as the status beside it.
const badgeVariants = cva(
  "flex h-5 w-fit items-center gap-1 rounded-full bg-[#efefef] px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-text dark:bg-drive-raised",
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
      <Icon className="size-2.5 shrink-0" />
      <span>{label}</span>
    </div>
  );
};

export default TransactionTypeBadge;
