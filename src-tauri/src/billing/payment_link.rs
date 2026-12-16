//! The one check every API-supplied payment link passes before the frontend
//! opens it in the system browser.
//!
//! The billing API answers a checkout or portal request with a URL, and the
//! frontend hands that string straight to the OS opener. A payment page is
//! where the user types card details, so Rust only lets a link through when
//! it is an `https` page on one of Stripe's own hosted-payment hosts
//! ([`PAYMENT_HOSTS`]); anything else is refused with
//! [`AppError::UntrustedPaymentLink`].
//!
//! The URL that goes back to the frontend is the parsed, re-serialised form,
//! so the string the browser opens is the one this check judged rather than
//! a raw value a different parser might read differently.

use crate::error::AppError;
use serde_json::Value;
use tracing::warn;

/// Hosts a payment link may point at, compared exactly (no subdomains).
///
/// - `checkout.stripe.com`: Stripe Checkout, which `create_subscription`
///   (`checkout_url`) and the Drive card checkout (`checkout_url`) answer with.
/// - `billing.stripe.com`: the Stripe Customer Portal, which
///   `get_customer_portal_url` (`portal_url`) answers with.
///
/// Nothing else in the billing commands opens a page, and no Hippius-hosted
/// payment page is returned by these endpoints, so none is listed. Exact
/// matching keeps every other `*.stripe.com` host (user content, docs,
/// dashboard) out.
pub const PAYMENT_HOSTS: &[&str] = &["checkout.stripe.com", "billing.stripe.com"];

/// Parse `raw` and return it if it is an `https` link to a [`PAYMENT_HOSTS`]
/// host on the default port with no userinfo. Host comparison is
/// case-insensitive (the parser lowercases it) and ignores one trailing dot
/// (the fully-qualified spelling of the same host). The returned URL always
/// carries the plain host: a browser treats `checkout.stripe.com.` as a
/// different origin, on which Stripe's own page does not load.
pub fn checked_payment_url(raw: &str) -> Result<reqwest::Url, AppError> {
    let Ok(mut url) = reqwest::Url::parse(raw.trim()) else {
        warn!(reason = "unparseable", "Refused a payment link from the billing API");
        return Err(AppError::UntrustedPaymentLink);
    };
    let host = url.host_str().unwrap_or_default();
    let reason = if url.scheme() != "https" {
        Some("scheme")
    } else if !url.username().is_empty() || url.password().is_some() {
        Some("userinfo")
    } else if url.port().is_some() {
        // `https://…:443` is normalised to no port by the parser, so any
        // explicit port left here is a non-default one.
        Some("port")
    } else if !is_payment_host(host) {
        Some("host")
    } else {
        None
    };
    match reason {
        None => {
            if host.ends_with('.') {
                let plain = host.trim_end_matches('.').to_string();
                if url.set_host(Some(&plain)).is_err() {
                    return Err(AppError::UntrustedPaymentLink);
                }
            }
            Ok(url)
        }
        Some(reason) => {
            // Scheme and host only: the path and query of a checkout link
            // name the payment session.
            warn!(reason, scheme = url.scheme(), host, "Refused a payment link from the billing API");
            Err(AppError::UntrustedPaymentLink)
        }
    }
}

fn is_payment_host(host: &str) -> bool {
    let host = host.strip_suffix('.').unwrap_or(host).to_ascii_lowercase();
    PAYMENT_HOSTS.contains(&host.as_str())
}

/// Check the payment link at `body[field]` in an API response that is
/// otherwise forwarded as-is, and replace it with its checked form.
///
/// Every caller asked the API for a page to open, so an answer without one
/// (no field, `null`, an empty or blank string, or no JSON object at all) is
/// [`AppError::PaymentLinkMissing`]: passed through, the button the user
/// pressed would do nothing and say nothing. Any other non-string value is
/// refused as untrusted, since the frontend would otherwise coerce it to a
/// string.
pub fn check_payment_link_field(body: &mut Value, field: &str) -> Result<(), AppError> {
    let Some(obj) = body.as_object_mut() else {
        warn!(field, reason = "not an object", "The billing API answered without a payment link");
        return Err(AppError::PaymentLinkMissing);
    };
    match obj.get(field) {
        None | Some(Value::Null) => {
            warn!(field, reason = "absent", "The billing API answered without a payment link");
            Err(AppError::PaymentLinkMissing)
        }
        Some(Value::String(raw)) if raw.trim().is_empty() => {
            warn!(field, reason = "empty", "The billing API answered without a payment link");
            Err(AppError::PaymentLinkMissing)
        }
        Some(Value::String(raw)) => {
            let checked = checked_payment_url(raw)?;
            obj.insert(field.to_string(), Value::String(checked.into()));
            Ok(())
        }
        Some(_) => {
            warn!(field, reason = "not a string", "Refused a payment link from the billing API");
            Err(AppError::UntrustedPaymentLink)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn stripe_checkout_and_portal_links_pass_unchanged() {
        for raw in [
            "https://checkout.stripe.com/c/pay/cs_live_a1B2c3#fidkdWxOYHwnPyd1blpxYHZxWjA0",
            "https://billing.stripe.com/p/session/live_YWNjdF8x",
        ] {
            assert_eq!(checked_payment_url(raw).expect(raw).as_str(), raw);
        }
    }

    #[test]
    fn host_case_trailing_dot_and_default_port_are_normalised() {
        for raw in [
            "https://CHECKOUT.Stripe.COM/c/pay/cs_1",
            "https://checkout.stripe.com./c/pay/cs_1",
            "https://checkout.stripe.com:443/c/pay/cs_1",
            "  https://checkout.stripe.com/c/pay/cs_1  ",
        ] {
            let url = checked_payment_url(raw).unwrap_or_else(|e| panic!("{raw} refused: {e:?}"));
            assert_eq!(url.as_str(), "https://checkout.stripe.com/c/pay/cs_1", "{raw}");
        }
    }

    #[test]
    fn every_untrusted_shape_is_refused() {
        for raw in [
            // userinfo: the real host is the part after '@'
            "https://checkout.stripe.com@evil.example/c/pay",
            "https://user:pass@checkout.stripe.com/c/pay",
            "https://checkout.stripe.com:x@evil.example/",
            // lookalike suffixes, prefixes and neighbours
            "https://checkout.stripe.com.evil.example/c/pay",
            "https://evilcheckout.stripe.com/c/pay",
            "https://checkout-stripe.com/c/pay",
            "https://stripe.com/c/pay",
            "https://dashboard.stripe.com/",
            "https://files.stripe.com/x",
            "https://checkout.stripe.com../c/pay",
            // homograph (Cyrillic i): the parser punycodes it, so it differs
            "https://checkout.str\u{0456}pe.com/c/pay",
            // backslash is a path separator in the browser's parser too
            "https://evil.example\\@checkout.stripe.com/",
            // non-https schemes
            "http://checkout.stripe.com/c/pay",
            "javascript:alert(1)//checkout.stripe.com",
            "file:///etc/passwd",
            "data:text/html,checkout.stripe.com",
            "ftp://checkout.stripe.com/",
            // non-default port
            "https://checkout.stripe.com:8443/c/pay",
            // IP literals and not-a-URL
            "https://127.0.0.1/c/pay",
            "https://[::1]/c/pay",
            "checkout.stripe.com/c/pay",
            "",
        ] {
            match checked_payment_url(raw) {
                Err(AppError::UntrustedPaymentLink) => {}
                other => panic!("{raw:?} must be refused, got {other:?}"),
            }
        }
    }

    #[test]
    fn a_forwarded_response_carries_the_checked_link() {
        let mut body = json!({ "intent_id": "i1", "checkout_url": "https://Checkout.Stripe.com./c/pay/cs_1" });
        check_payment_link_field(&mut body, "checkout_url").unwrap();
        assert_eq!(body["checkout_url"], "https://checkout.stripe.com/c/pay/cs_1");
        assert_eq!(body["intent_id"], "i1");
    }

    #[test]
    fn a_forwarded_response_with_a_foreign_link_is_refused() {
        let mut body = json!({ "checkout_url": "https://checkout.stripe.com.evil.example/" });
        assert!(matches!(
            check_payment_link_field(&mut body, "checkout_url"),
            Err(AppError::UntrustedPaymentLink)
        ));
        let mut body = json!({ "checkout_url": ["https://checkout.stripe.com/"] });
        assert!(matches!(
            check_payment_link_field(&mut body, "checkout_url"),
            Err(AppError::UntrustedPaymentLink)
        ));
    }

    /// An answer with no page to open is its own error, never a silent `Ok`
    /// the frontend would read as "nothing to do".
    #[test]
    fn a_response_without_a_link_is_missing() {
        for body in [
            json!({}),
            json!({ "intent_id": "i1" }),
            json!({ "checkout_url": null }),
            json!({ "checkout_url": "" }),
            json!({ "checkout_url": "   " }),
            json!([]),
            json!("x"),
        ] {
            let mut forwarded = body.clone();
            match check_payment_link_field(&mut forwarded, "checkout_url") {
                Err(AppError::PaymentLinkMissing) => {}
                other => panic!("{body} must be PaymentLinkMissing, got {other:?}"),
            }
        }
    }
}
