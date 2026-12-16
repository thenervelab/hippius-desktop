// Number input (SI: KB, MB, GB ... = 1000^n)
export function formatBytes(bytes: number, decimals: number = 2): string {
  if (bytes === 0) return "0 B";

  const k = 1000;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];

  const i = Math.max(
    0,
    Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)))
  );

  const value = bytes / Math.pow(k, i);
  return `${parseFloat(value.toFixed(dm))} ${sizes[i]}`;
}

// BigInt input (SI: KB, MB, GB ... = 1000^n) without BigInt literals
// Works with target < ES2020 as long as runtime supports BigInt.
export const formatBytesFromBigInt = (bytes: bigint, decimals = 2): string => {
  if (bytes === BigInt(0)) return "0 B";

  const k = BigInt(1000);
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ["B", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];

  // Find unit index using integer math to avoid precision loss
  let i = 0;
  let tmp = bytes;
  while (tmp >= k && i < sizes.length - 1) {
    tmp = tmp / k;
    i++;
  }

  // pow for BigInt (no literals)
  const pow = (base: bigint, exp: number): bigint => {
    let r = BigInt(1);
    for (let j = 0; j < exp; j++) r *= base;
    return r;
  };

  const unitDiv = pow(k, i); // 1000^i
  const scale = pow(BigInt(10), dm); // 10^dm
  const scaled = (bytes * scale) / unitDiv; // integer scaled value

  // Convert scaled integer to fixed-point string
  const s = scaled.toString();
  let out: string;
  if (dm === 0) {
    out = s;
  } else if (s.length <= dm) {
    out = "0." + "0".repeat(dm - s.length) + s;
  } else {
    out = s.slice(0, s.length - dm) + "." + s.slice(s.length - dm);
  }

  // Trim trailing zeros and trailing dot
  out = out.replace(/\.?0+$/, "");
  return `${out} ${sizes[i]}`;
};

/**
 * A size Rust has already worded, without decimals that say nothing:
 * "500.00 GB" reads "500 GB", and "321.50 GB" reads "321.5 GB".
 */
export function trimSizeZeros(size: string): string {
  return size.replace(/(\.\d*?)0+(?=\D|$)/, "$1").replace(/\.(?=\D|$)/, "");
}
