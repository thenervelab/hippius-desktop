import React from "react";

interface SectionCardProps {
  title: string;
  count: number;
  countLabel: string;
  countLabelPlural: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}

export default function SectionCard({ title, count, countLabel, countLabelPlural, action, children }: SectionCardProps) {
  return (
    <div className="flex flex-col items-center w-full rounded-[8px] border overflow-hidden bg-grey-light-300 border-grey-dark-100 dark:bg-black-primary-bg dark:border-black-300 shadow-[0px_1px_1.1px_rgba(0,0,0,0.04)]">
      {/* Header row */}
      <div className="flex h-[46px] w-full items-center justify-between pl-[14px] pr-[10px]">
        <div className="flex items-baseline gap-2">
          <p className="font-mono font-medium text-[12px] leading-[18px] tracking-[-0.24px] text-primary-40 dark:text-primary-brand-dark uppercase">
            {title}
          </p>
          <span className="text-[11px] text-grey-50 dark:text-grey-dark-600">
            {count} {count === 1 ? countLabel : countLabelPlural}
          </span>
        </div>
        {action}
      </div>
      {/* Inner white card */}
      <div className="flex flex-col w-full flex-1 border-t border-grey-dark-100 bg-white dark:bg-black-600 dark:border-black-300 overflow-hidden">
        {children}
      </div>
    </div>
  );
}
