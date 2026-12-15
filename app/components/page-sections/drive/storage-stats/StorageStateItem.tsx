import { cn } from "@/lib/utils";
import { FC, ReactNode } from "react";

interface StorageStateItemProps {
  icon: ReactNode;
  value: string | number;
  label: string;
  className?: string;
}

const StorageStateItem: FC<StorageStateItemProps> = ({
  icon,
  value,
  label,
  className,
}) => {
  return (
    <div
      className={cn(
        "flex items-center gap-[2.354px] shrink-0",
        className,
      )}
    >
      <div className="flex items-center text-drive-accent-link">{icon}</div>
      <span className="text-[10px] font-medium leading-none tracking-[-0.2px] text-drive-text-nav">
        {label}
      </span>
      <span className="text-[10px] font-medium leading-none tracking-[-0.2px] text-drive-text">
        {value}
      </span>
    </div>
  );
};

export default StorageStateItem;
