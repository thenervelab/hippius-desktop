//! Shared blockchain types returned over IPC.

use serde::Serialize;

/// On-chain referral code with its accumulated reward.
#[derive(Serialize, Clone)]
pub struct ReferralLink {
    pub code: String,
    pub reward: String,
}
