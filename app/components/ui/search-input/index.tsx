"use client";

import React, { useEffect, useRef } from "react";
import { Icons } from "@/components/ui";
import { cn } from "@/app/lib/utils";
import { isTypingTarget } from "@/app/lib/hooks/useTrashShortcuts";

interface SearchInputProps {
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  className?: string;
  inView?: boolean;
  disabled?: boolean;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value = "",
  onChange,
  placeholder = "Search",
  className,
  inView = true,
  disabled = false,
}) => {
  // Matches the Figma pill search styling and exposes a clear button when populated.
  const inputRef = useRef<HTMLInputElement>(null);
  const hasValue = value.trim().length > 0;

  // The field shows "/" as its key, so the key works: it goes to this list's
  // search, as Cmd or Ctrl and F goes to the one in the top bar. Not while
  // typing, and not behind an open dialog (which hides the page it covers).
  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const input = inputRef.current;
      if (!input || input.closest('[aria-hidden="true"], [inert], [hidden]')) return;
      event.preventDefault();
      input.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled]);

  return (
    <div
      className={cn(
        "relative opacity-0 translate-y-4 w-full h-8 duration-500 delay-200",
        inView && "opacity-100 translate-y-0",
        className,
      )}
    >
      <div
        className={cn(
          // The Drive web search field's look (src/components/ui/
          // SearchInput.tsx) at this field's own size.
          "flex items-center w-full h-full rounded-full",
          "bg-drive-muted dark:bg-drive-surface",
          "border border-drive-border shadow-inset-bevel",
          "transition-colors hover:border-drive-border-strong",
          "focus-within:border-drive-accent",
          disabled && "opacity-70 cursor-not-allowed",
        )}
        onClick={() => {
          if (disabled) return;
          inputRef.current?.focus();
        }}
      >
        <span className="flex items-center pl-[8px] pointer-events-none">
          <Icons.Search className="size-[14px] text-drive-text-subtle" />
        </span>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => onChange?.(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={disabled}
          autoComplete="new-password"
          className={cn(
            "min-w-0 flex-1 h-full bg-transparent",
            "pl-[6px] pr-[8px] py-[4px]",
            "font-sans font-medium text-[12px] leading-none tracking-[-0.12px]",
            "text-drive-text placeholder:text-drive-text-subtle",
            "outline-none",
          )}
        />
        {hasValue && !disabled && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onChange?.("");
              inputRef.current?.focus();
            }}
            className={cn(
              "mr-[6px] flex items-center justify-center size-[20px] rounded-full",
              "border border-drive-border bg-drive-surface text-drive-icon transition-colors hover:text-drive-text dark:bg-drive-raised",
            )}
          >
            <Icons.Close className="size-3" />
          </button>
        )}
        {!hasValue && (
          <span
            aria-hidden
            className={cn(
              "mr-[6px] flex items-center justify-center size-[20px] rounded-full",
              "border border-drive-border bg-drive-surface text-drive-text-body dark:bg-drive-raised",
              "text-[10.5px] leading-[12px] font-medium",
            )}
          >
            /
          </span>
        )}
      </div>
    </div>
  );
};

export default SearchInput;
