/**
 * A size Rust has already worded, without decimals that say nothing:
 * "500.00 GB" reads "500 GB", and "321.50 GB" reads "321.5 GB".
 */
export function trimSizeZeros(size: string): string {
  return size.replace(/(\.\d*?)0+(?=\D|$)/, "$1").replace(/\.(?=\D|$)/, "");
}
