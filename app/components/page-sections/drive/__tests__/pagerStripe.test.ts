import { describe, expect, it } from "vitest";

import { ROW_STRIPE, pagerStripeClass } from "../pagerStripe";
import { FILE_TABLE_ROW_CLASS } from "../files-table/fileTableStyles";

describe("pagerStripeClass", () => {
  // The footer is row N+1. Twenty rows end on even, so the footer is odd; a
  // footer that repeated the even band would close the block on two identical
  // bands, which is what an even page size exposed.
  it("gives an even row count the odd band", () => {
    expect(pagerStripeClass(20)).toBe(ROW_STRIPE.odd);
  });

  // Fifteen rows end on odd, so the footer is even. This was right before
  // only because the card behind it happened to be that colour.
  it("gives an odd row count the even band", () => {
    expect(pagerStripeClass(15)).toBe(ROW_STRIPE.even);
  });

  it("follows the rows actually rendered, not the page size", () => {
    // A last page holding 19 of 20 ends on odd, so its footer is even even
    // though a full page of that size would have been odd.
    expect(pagerStripeClass(19)).toBe(ROW_STRIPE.even);
    expect(pagerStripeClass(20)).toBe(ROW_STRIPE.odd);
  });

  it("treats an empty page as if the next row were the first", () => {
    expect(pagerStripeClass(0)).toBe(ROW_STRIPE.odd);
  });
});

describe("the bands match the row's own striping", () => {
  // Two copies of these classes is how the footer and the rows drift apart.
  it("uses the same pair the table row declares", () => {
    expect(ROW_STRIPE.odd).not.toBe(ROW_STRIPE.even);
    const row = FILE_TABLE_ROW_CLASS.split(" ");
    expect(row).toContain(`odd:${ROW_STRIPE.odd}`);
    expect(row).toContain(`even:${ROW_STRIPE.even}`);
  });
});
