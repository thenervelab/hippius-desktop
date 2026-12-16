// The look of a table inside a `Panel` (shared links, tickets, billing
// history): the files table's headings, lines and inset stripes, on 36px rows,
// which leave room for a pill or a small button.

/** On `TableWrapper`: no box of its own, and the line under the headings from edge to edge. */
export const PANEL_TABLE_WRAPPER =
  "rounded-none border-0 bg-transparent bg-[linear-gradient(var(--drive-border),var(--drive-border))] bg-[length:100%_1px] bg-[position:0_30px] bg-no-repeat px-[7px] pb-1.5";

/** On `Table`: cells with borders and corners of their own. */
export const PANEL_TABLE = "border-separate border-spacing-0";

/** The lines between the columns; none before the first or the menu at the end. */
const COLUMN_LINES = "border-0 border-l border-solid border-drive-border first:border-l-0 last:border-l-0";

/** On `Th`: a 30px heading, its line, then the air before the first row. */
export const PANEL_TABLE_HEADING = `h-9 px-2 pb-0 pt-1.5 align-top ${COLUMN_LINES} text-drive-text-faint`;

/** On a body `Tr`. The cells paint the stripe, which is what lets its ends be rounded. */
export const PANEL_TABLE_ROW =
  "group/row odd:[--row-fill:var(--drive-overlay)] even:[--row-fill:var(--drive-canvas)] hover:[--row-fill:var(--drive-row-active)] [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg [&>td]:bg-[var(--row-fill)]";

/** On `Td`. */
export const PANEL_TABLE_CELL = `h-9 px-2 py-0 ${COLUMN_LINES}`;
