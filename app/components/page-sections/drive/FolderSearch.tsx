"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";

import { SearchInput } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import { isTypingTarget } from "@/app/lib/hooks/useTrashShortcuts";

/**
 * The search of the list on screen, beside the card's title: an icon until it
 * is wanted, then a field in the same place. "/" opens it, as it did when the
 * field was always there; Escape, or leaving it empty, puts the icon back.
 */
export default function FolderSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  /** What is searched ("Search this folder"): the field's hint and its name. */
  placeholder: string;
}) {
  const [opened, setOpened] = useState(false);
  const fieldRef = useRef<HTMLDivElement>(null);
  const open = opened || value !== "";

  useEffect(() => {
    if (open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      setOpened(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (opened) fieldRef.current?.querySelector("input")?.focus();
  }, [opened]);

  if (!open) {
    return (
      <IconButton label={placeholder} showTitle size="xs" onClick={() => setOpened(true)}>
        <Search aria-hidden />
      </IconButton>
    );
  }
  return (
    <div
      ref={fieldRef}
      onBlur={(event) => {
        if (value === "" && !event.currentTarget.contains(event.relatedTarget)) setOpened(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onChange("");
        setOpened(false);
      }}
    >
      <SearchInput value={value} onChange={onChange} placeholder={placeholder} className="w-[200px] max-w-full" />
    </div>
  );
}
