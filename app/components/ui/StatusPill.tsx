import { cn } from "@/lib/utils";

export type StatusPillState =
  | { kind: "progress"; percent: number }
  | { kind: "pending" }
  | { kind: "synced" }
  | { kind: "active" }
  | { kind: "error" };

type SettledKind = "pending" | "synced" | "active" | "error";

/** The dot each settled state draws: a solid centre on a pale ring. */
const DOT: Record<SettledKind, { ring: string; core: string; label: string }> = {
  pending: { ring: "color-mix(in srgb, #feb101 22%, transparent)", core: "#feb101", label: "Pending" },
  synced: { ring: "color-mix(in srgb, #04c870 20%, transparent)", core: "#04c870", label: "Synced" },
  active: { ring: "color-mix(in srgb, var(--drive-accent) 20%, transparent)", core: "var(--drive-accent)", label: "Syncing" },
  error: { ring: "color-mix(in srgb, #ff6d61 20%, transparent)", core: "#ff6d61", label: "Error" },
};

/**
 * The same states where the pill itself takes their colour (a drive's).
 * The words are a darker shade of the tint, so the 10px text keeps at least
 * 4.5:1 against its own fill (WCAG AA) in light: 5.3 green, 5.5 amber, 6.2
 * blue, 5.2 red. Dark already passes with the theme's tokens (5.4 to 6.1).
 */
const TINT: Record<SettledKind, string> = {
  pending: "bg-[#fbecd0] text-[#875400] dark:bg-drive-warning/15 dark:text-drive-warning",
  synced: "bg-[#d7ebe2] text-[#036b3c] dark:bg-drive-success/15 dark:text-drive-success",
  active: "bg-drive-accent/10 text-drive-accent-deep dark:bg-drive-accent/10 dark:text-drive-accent-deep",
  error: "bg-[#fbdedb] text-[#b42318] dark:bg-drive-danger-solid/15 dark:text-drive-danger",
};

/**
 * The small grey pill beside an upload or a synced file: a pie and a
 * percent while it moves, then Pending, Synced or Error with a dot.
 */
export default function StatusPill({
  state,
  label,
  tinted = false,
  className,
}: {
  state: StatusPillState;
  /** Overrides the word the state would show (a translated or longer label). */
  label?: string;
  /** In the state's own colour rather than grey, as beside a drive's name. */
  tinted?: boolean;
  className?: string;
}) {
  const percent =
    state.kind === "progress"
      ? Math.round(Math.min(100, Math.max(0, state.percent)))
      : null;
  const text = label ?? (percent !== null ? `${percent}%` : DOT[state.kind as keyof typeof DOT].label);

  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-[3px] rounded-full bg-[#efefef] px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-text dark:bg-drive-raised",
        tinted && state.kind !== "progress" && cn("h-[19px]", TINT[state.kind]),
        className,
      )}
    >
      {percent !== null ? (
        <span
          aria-hidden
          className="size-3 shrink-0 rounded-full"
          style={{
            // A pie from three o'clock, clockwise, as the design draws it.
            background: `conic-gradient(from 90deg, var(--drive-accent) ${percent}%, color-mix(in srgb, var(--drive-accent) 20%, transparent) 0)`,
          }}
        />
      ) : (
        <span
          aria-hidden
          className="flex size-2.5 shrink-0 items-center justify-center rounded-full"
          style={{ background: DOT[state.kind as keyof typeof DOT].ring }}
        >
          <span
            className="size-[5px] rounded-full"
            style={{ background: DOT[state.kind as keyof typeof DOT].core }}
          />
        </span>
      )}
      {/* Taller than the letters: at the pill's own line height the cut that
          `truncate` makes took the foot off a g, p or y. */}
      <span className="truncate leading-[14px]">{text}</span>
    </span>
  );
}
