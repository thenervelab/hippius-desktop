import { GLASS_BUTTON, GLASS_FOCUS, GLASS_PRIMARY } from "@/app/lib/capture/glass";

// Every label stays on one line (`whitespace-nowrap`): the card is 316 pt
// wide. The row is one primary that takes the room left (`flex-1`,
// `min-w-0`), a compact secondary sized to its label (`shrink-0`) and at most
// one 32 pt icon button; the rest of the actions live in the More menu.
const ACTION = "flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[12px]";
export const PRIMARY_ACTION = `${ACTION} min-w-0 flex-1 ${GLASS_PRIMARY}`;
export const SECONDARY_ACTION = `${ACTION} shrink-0 bg-white/10 font-medium ${GLASS_BUTTON}`;
export const ICON_ACTION = `grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 ${GLASS_BUTTON}`;
/** The yes of a question that throws something away, red as the pill's. */
export const DANGER_ACTION = `${ACTION} min-w-0 flex-1 bg-drive-danger-fill font-semibold text-white hover:bg-drive-danger-fill/90 disabled:opacity-40 ${GLASS_FOCUS}`;
