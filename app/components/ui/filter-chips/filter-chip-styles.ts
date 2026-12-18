/**
 * The filter chip: FILE TYPE, SIZE, DATE RANGE in the drive toolbar.
 *
 * 32px tall, 7px radius, Geist Mono 12px uppercase on the raised surface,
 * with the chip border and the raised shadow. Width is the caller's, so each
 * chip fits its own longest label.
 */
export const FILTER_CHIP_TRIGGER =
  "group inline-flex h-8 shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-chip border border-drive-chip-border bg-drive-raised py-1.5 pl-[9px] pr-[7px] font-mono text-mono-label uppercase text-drive-text shadow-raised transition-colors hover:bg-drive-row-active data-[state=open]:bg-drive-row-active [&_svg]:shrink-0";

/**
 * The same chip showing an applied filter ("Type: PDF" with a remove button).
 * Its label keeps Geist: the value can be a name, which reads badly in mono
 * capitals.
 */
export const FILTER_CHIP_APPLIED =
  "inline-flex h-8 items-center gap-1.5 rounded-chip border border-drive-chip-border bg-drive-raised py-1.5 pl-2.5 pr-2 text-body-04 text-drive-text shadow-raised";
