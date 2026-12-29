"use client";

import { FC, useState } from "react";
import cn from "@/app/lib/utils/cn";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import { modKeyHint } from "@/app/lib/utils/shortcutHint";

/**
 * The "open search" keyboard hint: "⌘F" on a Mac, "Ctrl+F" on Windows and
 * Linux, written as every menu and tooltip writes a shortcut
 * (`modKeyHint`). The top bar's field, the open palette and the Settings
 * search show it.
 *
 * Platform detection runs once, synchronously, via a lazy `useState` so the
 * correct hint paints on first render (no async flash). It is
 * presentation-only: the shortcut handlers accept both modifiers whatever
 * is shown.
 */
const SearchShortcutHint: FC<{ className?: string; /** The key after the modifier: F opens file search, K settings search. */ letter?: string }> = ({
  className,
  letter = "F",
}) => {
  const [isMac] = useState(isMacPlatform);

  return (
    <span
      aria-hidden
      className={cn(
        "flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium text-drive-text/30",
        className,
      )}
    >
      {modKeyHint(letter, isMac)}
    </span>
  );
};

export default SearchShortcutHint;
