"use client";

import { List } from "lucide-react";

import { Icons } from "@/components/ui";
import SegmentedControl, {
  type SegmentedControlOption,
} from "@/components/ui/SegmentedControl";

export type ViewMode = "list" | "card";

const OPTIONS: readonly SegmentedControlOption<ViewMode>[] = [
  { value: "list", label: <List aria-hidden />, ariaLabel: "List View" },
  { value: "card", label: <Icons.Category aria-hidden />, ariaLabel: "Card View" },
];

/** List or cards: the Drive's own switch, on every page that shows its rows. */
export default function ViewModeToggle({
  viewMode,
  setViewMode,
}: {
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
}) {
  return (
    <SegmentedControl
      size="icon"
      ariaLabel="View"
      options={OPTIONS}
      value={viewMode}
      onChange={setViewMode}
    />
  );
}
