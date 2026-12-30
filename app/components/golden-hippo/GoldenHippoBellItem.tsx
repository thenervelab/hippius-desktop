"use client";

/**
 * The bell's "This week's gift is ready" (`bell.ts`), drawn like the bell's
 * other rows: the gift art, the title, the line under it, and the unread dot. A real
 * button, so it is reached and opened from the keyboard. Selecting it reads
 * it for this round and opens the gift dialog.
 */


import { forwardRef, type ButtonHTMLAttributes } from "react";

import { GOLDEN_HIPPO_GIFT_ART } from "@/lib/golden-hippo/card-view";
import { cn } from "@/lib/utils";

import { useGoldenHippo } from "./GoldenHippoProvider";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onSelect"> & {
  onSelect?: () => void;
};

/**
 * Takes a ref and any other button props, so the bell can make it one of
 * its menu items (`Menubar.Item asChild`) and the arrow keys reach it.
 */
const GoldenHippoBellItem = forwardRef<HTMLButtonElement, Props>(function GoldenHippoBellItem(
  { onSelect, onClick, className, ...rest },
  ref,
) {
  const hippo = useGoldenHippo();
  const item = hippo?.bellItem;
  if (!hippo || !item) return null;
  return (
    <button
      {...rest}
      ref={ref}
      type="button"
      data-testid="golden-hippo-bell-item"
      data-unread={item.unread ? "true" : "false"}
      aria-label={`${item.title}. ${item.line}${item.unread ? ". Unread" : ""}`}
      onClick={(event) => {
        onClick?.(event);
        onSelect?.();
        // After the menu has closed, so the dialog takes focus rather than the bell.
        setTimeout(() => hippo.openFromBell(), 0);
      }}
      className={cn(
        "relative flex w-full items-start gap-[10px] rounded-[8px] px-[10px] py-[12px] text-left outline-none transition-colors",
        "hover:bg-grey-light-300 focus-visible:ring-2 focus-visible:ring-primary-50 data-[highlighted]:bg-grey-light-300 dark:hover:bg-[#252525] dark:data-[highlighted]:bg-[#252525]",
        item.unread && "bg-grey-light-300 dark:bg-[#1e1e1e]",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-[2px] w-[2px] flex-shrink-0 self-stretch rounded-full",
          item.unread ? "bg-primary-50" : "bg-grey-dark-100 dark:bg-[#3a3a3a]",
        )}
      />
      <img src={GOLDEN_HIPPO_GIFT_ART} alt="" width={44} height={33} className="mt-0.5 h-[33px] w-[44px] flex-shrink-0 rounded-[6px] object-cover" />
      <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
        <span className="truncate text-[14px] font-medium leading-normal text-[#0a0a0a] dark:text-white">{item.title}</span>
        <span className="line-clamp-2 text-[13px] font-medium leading-normal text-[#0a0a0a] opacity-40 dark:text-white">
          {item.line}
        </span>
      </span>
      {item.unread ? <span aria-hidden className="size-[13px] flex-shrink-0 rounded-full bg-primary-50" /> : null}
    </button>
  );
});

export default GoldenHippoBellItem;
