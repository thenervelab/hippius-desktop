"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { ticketCategoryLabel } from "./ticketCategories";

interface CategoryBadgeProps {
  category: string;
  className?: string;
}

const CategoryBadge: React.FC<CategoryBadgeProps> = ({
  category,
  className,
}) => {
  const label = ticketCategoryLabel(category);

  return (
    <span
      className={cn(
        "truncate text-body-04 text-drive-text-muted",
        className
      )}
    >
      {label}
    </span>
  );
};

export default CategoryBadge;
