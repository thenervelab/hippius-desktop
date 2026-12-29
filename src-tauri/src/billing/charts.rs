//! Storage capacity for a monthly credit amount: how many GB it buys, the
//! label a plan card shows, and what that much storage suits.
//! [`calculate_storage_capacity`] is the command; `storage_overview` prices
//! capacity through the same helpers.

/// Pre-computed storage capacity info for a subscription plan.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageCapacityInfo {
    pub storage_gb: u64,
    pub storage_display: String,
    pub usage_description: String,
}

/// Calculate storage capacity for given credit amounts.
///
/// Returns max GB, formatted display string, and ideal usage description
/// for each credit amount.
#[tauri::command]
pub fn calculate_storage_capacity(credits_per_month: Vec<f64>) -> Vec<StorageCapacityInfo> {
    credits_per_month
        .iter()
        .map(|&credits| {
            // Binary search for max GB
            let mut low: u64 = 0;
            let mut high: u64 = 1_000_000;
            let mut max_gb: u64 = 0;

            while low <= high {
                let mid = u64::midpoint(low, high);
                let cost = calculate_storage_cost_internal("ipfs", "per-month", mid as f64);
                if cost <= credits {
                    max_gb = mid;
                    low = mid + 1;
                } else {
                    if mid == 0 {
                        break;
                    }
                    high = mid - 1;
                }
            }

            // Display-only — see `format_storage_display`. The frontend
            // appends " storage on Hippius".
            let storage_display = format_storage_display(max_gb);

            let usage_description = if credits <= 3.0 {
                "Ideal for Personal Backups"
            } else if credits <= 15.0 {
                "Ideal for Small Businesses"
            } else if credits <= 50.0 {
                "Ideal for Growing Businesses"
            } else if credits <= 100.0 {
                "Ideal for Scaling Businesses"
            } else if credits <= 150.0 {
                "Ideal for Medium Businesses"
            } else if credits <= 450.0 {
                "Ideal for Large Businesses"
            } else {
                "Enterprise Level Solution"
            }
            .to_string();

            StorageCapacityInfo {
                storage_gb: max_gb,
                storage_display,
                usage_description,
            }
        })
        .collect()
}

/// Plan-card label for a binary-searched GB capacity.
///
/// 1000 GB costs a hair over 3 credits, so the search lands 1 GB short
/// of a round thousand. Switch to TB from 500 GB and round, so the
/// marketed SKUs read 1 / 50 / 150 TB. Do not change `storage_gb`.
///
/// Shared with [`crate::billing::storage_overview`] so the home card,
/// plan chip, and Billing SKUs cannot disagree about one credit amount.
pub(crate) fn format_storage_display(max_gb: u64) -> String {
    const GB_PER_TB: f64 = 1000.0;
    const MIN_TB_DISPLAY_GB: u64 = 500;

    if max_gb < MIN_TB_DISPLAY_GB {
        let gb_str = add_commas_to_int(&max_gb.to_string());
        return format!("{gb_str} GB");
    }

    let storage_tb = max_gb as f64 / GB_PER_TB;
    if storage_tb >= 10.0 {
        let tb = storage_tb.round() as u64;
        format!("{} TB", add_commas_to_int(&tb.to_string()))
    } else {
        format!("{storage_tb:.2} TB")
    }
}

/// `1234567` as `1,234,567`.
fn add_commas_to_int(s: &str) -> String {
    let (neg, digits) = if let Some(stripped) = s.strip_prefix('-') {
        (true, stripped)
    } else {
        (false, s)
    };
    let mut result = String::new();
    for (i, ch) in digits.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            result.push(',');
        }
        result.push(ch);
    }
    let ordered: String = result.chars().rev().collect();
    if neg { format!("-{ordered}") } else { ordered }
}

/// Internal helper that doesn't go through Tauri IPC.
fn calculate_storage_cost_internal(storage_type: &str, timeframe: &str, num_of_gb: f64) -> f64 {
    let per_block_time: f64 = 6.0;
    let (per_block_charge, first_hour_charge) = match storage_type {
        "s3" | "ipfs" => (6.7878e-9, 0.000_031_5),
        _ => return 0.0,
    };
    let timeframe_duration = match timeframe {
        "first-hour" => 3600.0,
        "per-month" => 2.628e6,
        "per-year" => 3.154e7,
        _ => return 0.0,
    };
    let first_hour_duration = 3600.0;
    let first_hour_cost = first_hour_charge * num_of_gb;
    let timeframe_minus_first_hour = timeframe_duration - first_hour_duration;
    let single_block_charge = per_block_charge * num_of_gb;
    let block_charge_count = timeframe_minus_first_hour / per_block_time;
    first_hour_cost + single_block_charge * block_charge_count
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    /// The pricing model behind every capacity: a flat first hour, then a
    /// charge per 6 s block.
    #[test]
    fn storage_cost_follows_the_pricing_model() {
        assert!((calculate_storage_cost_internal("ipfs", "first-hour", 1.0) - 0.000_031_5).abs() < 1e-10);
        assert!(calculate_storage_cost_internal("ipfs", "per-month", 1.0) > 0.0);
        assert!(calculate_storage_cost_internal("s3", "per-year", 0.5) > 0.0);
        assert!(calculate_storage_cost_internal("ipfs", "per-month", 0.0).abs() < f64::EPSILON);
        assert!(calculate_storage_cost_internal("unknown", "per-month", 1.0).abs() < f64::EPSILON);
        assert!(calculate_storage_cost_internal("ipfs", "weekly", 1.0).abs() < f64::EPSILON);
    }

    /// Regression: integer division `max_gb / 1000` for small balances
    /// collapses any sub-1000 GB capacity to "0 TB" — a 0.74-credit
    /// balance (~246 GB) would render as "≈0 GB / 0 TB" in the UI.
    /// Sub-500 GB stays in GB; SKUs near a terabyte switch to TB.
    #[test]
    fn storage_display_small_credits_shows_gb() {
        let info = calculate_storage_capacity(vec![0.74]);
        assert_eq!(info.len(), 1);
        let display = &info[0].storage_display;
        assert!(display.ends_with(" GB"), "expected GB unit, got: {display}");
        // Sanity: must NOT collapse to "0 GB".
        assert!(!display.starts_with("0 GB"), "regressed to zero-GB display: {display}");
        // Storage capacity itself should be in the hundreds-of-GB range.
        assert!(info[0].storage_gb > 100, "got {} GB", info[0].storage_gb);
    }

    #[test]
    fn storage_display_zero_credits() {
        let info = calculate_storage_capacity(vec![0.0]);
        assert_eq!(info[0].storage_gb, 0);
        assert_eq!(info[0].storage_display, "0 GB");
    }

    #[test]
    fn storage_display_medium_credits_shows_tb_with_decimals() {
        // 10 credits → ~3.3 TB, well under the 10 TB threshold so we expect
        // the two-decimal TB format.
        let info = calculate_storage_capacity(vec![10.0]);
        let display = &info[0].storage_display;
        assert!(display.ends_with(" TB"), "expected TB unit, got: {display}");
        assert!(display.contains('.'), "expected fractional TB under 10 TB, got: {display}");
    }

    #[test]
    fn storage_display_large_credits_shows_integer_tb() {
        // 1000 credits → ~333 TB, above the 10 TB threshold so we expect
        // an integer TB value with thousands grouping.
        let info = calculate_storage_capacity(vec![1000.0]);
        let display = &info[0].storage_display;
        assert!(display.ends_with(" TB"), "expected TB unit, got: {display}");
        assert!(!display.contains('.'), "expected integer TB above 10 TB, got: {display}");
    }

    /// H-021: the binary search lands one GB under a round thousand, and
    /// flooring TB then advertised 999 GB / 49 TB / 149 TB. Display
    /// rounds; `storage_gb` must NOT follow, or capacity math inflates.
    #[test]
    fn marketed_plan_skus_round_the_label_not_the_gb() {
        let info = calculate_storage_capacity(vec![3.0, 15.0, 150.0, 450.0]);
        assert_eq!(info[0].storage_display, "1.00 TB");
        assert_eq!(info[1].storage_display, "5.00 TB");
        assert_eq!(info[2].storage_display, "50 TB");
        assert_eq!(info[3].storage_display, "150 TB");

        assert!(
            info[0].storage_gb < 1000,
            "3-credit capacity must stay the searched GB, not snap to 1000; got {}",
            info[0].storage_gb
        );
        assert!(
            info[1].storage_gb < 5_000,
            "15-credit capacity must stay the searched GB, not snap to 5000; got {}",
            info[1].storage_gb
        );
        assert!(
            info[2].storage_gb < 50_000,
            "150-credit capacity must stay under 50 TB in GB; got {}",
            info[2].storage_gb
        );
        assert!(
            info[3].storage_gb < 150_000,
            "450-credit capacity must stay under 150 TB in GB; got {}",
            info[3].storage_gb
        );
    }

    #[test]
    fn format_storage_display_keeps_small_values_in_gb() {
        assert_eq!(format_storage_display(0), "0 GB");
        assert_eq!(format_storage_display(246), "246 GB");
        assert_eq!(format_storage_display(499), "499 GB");
    }

    #[test]
    fn format_storage_display_rounds_sku_sized_tb() {
        assert_eq!(format_storage_display(500), "0.50 TB");
        assert_eq!(format_storage_display(999), "1.00 TB");
        assert_eq!(format_storage_display(4_999), "5.00 TB");
        assert_eq!(format_storage_display(49_991), "50 TB");
        assert_eq!(format_storage_display(149_975), "150 TB");
    }
}
