// How the app writes a date. One style everywhere, in the reader's own time
// zone: "Dec 15, 2026 at 4:27 am", its day alone, or the short day a narrow
// place has room for. Fixed English, as the rest of the app is, so a date
// reads the same on every computer.

type DateInput = Date | string | number | bigint;

/** What stands in for a date that is missing or unreadable. */
const NO_DATE = "—";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** A `Date`, or null when it cannot be read. A number under 1e10 is Unix seconds, anything larger milliseconds. */
function toDate(input: DateInput): Date | null {
  let date: Date;
  if (input instanceof Date) {
    date = input;
  } else if (typeof input === "number" || typeof input === "bigint") {
    const value = Number(input);
    date = new Date(Math.abs(value) < 1e10 ? value * 1000 : value);
  } else {
    date = new Date(input);
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "4:27 am" */
export function formatTime(input: DateInput): string {
  const date = toDate(input);
  if (!date) return NO_DATE;
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours % 12 || 12}:${minutes} ${hours >= 12 ? "pm" : "am"}`;
}

/** "Dec 15, 2026" */
export function formatDay(input: DateInput): string {
  const date = toDate(input);
  if (!date) return NO_DATE;
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

/** "Dec 15", with the year once it is not this one. */
export function formatShortDay(input: DateInput, now: Date | number = Date.now()): string {
  const date = toDate(input);
  if (!date) return NO_DATE;
  return date.getFullYear() === new Date(now).getFullYear()
    ? `${MONTHS[date.getMonth()]} ${date.getDate()}`
    : formatDay(date);
}

/** "Dec 15, 2026 at 4:27 am" */
export function formatDate(input: DateInput): string {
  const date = toDate(input);
  if (!date) return NO_DATE;
  return `${formatDay(date)} at ${formatTime(date)}`;
}
