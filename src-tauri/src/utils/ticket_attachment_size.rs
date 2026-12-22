//! How large a support ticket attachment may be, and how a photo over that
//! is made small enough to send.
//!
//! The API documents 5 MB per file, but today a request body over about
//! 1 MB is refused in front of it (HTTP 413, an HTML page): a 0.41 MB photo
//! attaches, a 1.26 MB one does not. So every file is held to
//! [`MAX_ATTACHMENT_BYTES`], and a photo over it is made smaller first
//! ([`prepare`]). Raise the constant when the server takes more; the copy in
//! `app/lib/ticketAttachmentHint.ts` names it and a test keeps them together.

use std::io::Cursor;
use std::path::Path;

use crate::error::AppError;

/// Largest file sent as a ticket attachment, in bytes.
pub const MAX_ATTACHMENT_BYTES: u64 = 1_000_000;

/// A photo made smaller is saved at or under this size: a margin below the
/// limit, so the request around it still fits.
pub const PHOTO_TARGET_BYTES: u64 = MAX_ATTACHMENT_BYTES / 10 * 9;

/// Largest photo opened to be made smaller: a bigger one is refused rather
/// than decoded whole.
pub const MAX_PHOTO_SOURCE_BYTES: u64 = 40 * 1024 * 1024;

/// Longest side of a photo made smaller, in pixels.
pub const PHOTO_MAX_EDGE: u32 = 2560;

/// JPEG quality of each try at one size; then the next, smaller size.
const PHOTO_QUALITIES: [u8; 3] = [85, 75, 65];

/// Each further size is this much of the one before.
const SHRINK_STEP: f64 = 0.75;

/// Below this longest side a picture is no longer worth sending.
const MIN_EDGE: u32 = 640;

/// Photos this build can open and save again: JPEG and PNG (the `image`
/// crate is built with those decoders). A GIF may move and is sent as it is;
/// a WebP over the limit is refused like any other file.
const PHOTO_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png"];

/// A file other than a photo over the limit.
pub const TOO_LARGE: &str = "This file is over 1 MB. Attach a smaller file.";
/// A photo that stays over the limit at the smallest size tried, or one too
/// large to open.
pub const PHOTO_TOO_LARGE: &str = "This picture can't be made smaller than 1 MB. Attach a smaller one.";
/// A photo that could not be decoded.
pub const UNREADABLE_PHOTO: &str = "This picture couldn't be opened. Save it as JPEG or PNG, then attach it again.";

/// Whether `name` is a photo this build can make smaller ([`PHOTO_EXTENSIONS`]).
pub fn is_photo(name: &str) -> bool {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|e| PHOTO_EXTENSIONS.contains(&e.as_str()))
}

/// The most bytes a file called `name` may have when picked: a photo can be
/// larger, as it is made smaller before it is sent.
pub fn size_cap(name: &str) -> u64 {
    if is_photo(name) { MAX_PHOTO_SOURCE_BYTES } else { MAX_ATTACHMENT_BYTES }
}

/// Whether a file called `name` of `len` bytes is within [`size_cap`].
pub fn check_size(name: &str, len: u64) -> Result<(), AppError> {
    if len > size_cap(name) {
        let reason = if is_photo(name) { PHOTO_TOO_LARGE } else { TOO_LARGE };
        return Err(AppError::Validation(reason.into()));
    }
    Ok(())
}

/// The bytes and name a file is sent with: as it is when within
/// [`MAX_ATTACHMENT_BYTES`], a photo made smaller ([`shrink_photo`]) and
/// named `.jpg` when over it, and anything else over it refused. Blocking.
pub fn prepare(bytes: Vec<u8>, name: &str) -> Result<(Vec<u8>, String), AppError> {
    if bytes.len() as u64 <= MAX_ATTACHMENT_BYTES {
        return Ok((bytes, name.to_string()));
    }
    if !is_photo(name) {
        return Err(AppError::Validation(TOO_LARGE.into()));
    }
    Ok((shrink_photo(&bytes)?, jpeg_name(name)))
}

/// `name` with its extension replaced by `.jpg`.
pub fn jpeg_name(name: &str) -> String {
    let stem = Path::new(name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    if stem.is_empty() {
        "picture.jpg".to_string()
    } else {
        format!("{stem}.jpg")
    }
}

/// The sizes to try for a picture of `width` x `height`: its longest side at
/// most [`PHOTO_MAX_EDGE`], then smaller by [`SHRINK_STEP`] each round, down
/// to [`MIN_EDGE`]. Never larger than the picture.
pub fn resize_steps(width: u32, height: u32) -> Vec<(u32, u32)> {
    let longest = f64::from(width.max(height));
    if longest <= 0.0 {
        return Vec::new();
    }
    let mut steps = Vec::new();
    let mut scale = (f64::from(PHOTO_MAX_EDGE) / longest).min(1.0);
    loop {
        // Never larger than the picture, so the rounded sizes fit in u32.
        let size = (
            ((f64::from(width) * scale).round() as u32).max(1),
            ((f64::from(height) * scale).round() as u32).max(1),
        );
        steps.push(size);
        let next = scale * SHRINK_STEP;
        if longest * next < f64::from(MIN_EDGE) {
            break;
        }
        scale = next;
    }
    steps
}

/// Make a photo small enough to send: drawn at most [`PHOTO_MAX_EDGE`] pixels
/// on its longest side and saved as JPEG, lower quality first and then
/// smaller, until it is at or under [`PHOTO_TARGET_BYTES`]. Its EXIF
/// orientation is applied first, so it stays the right way up, and nothing
/// of its metadata (camera, place) is written back. A transparent PNG's
/// clear parts become white. Blocking.
pub fn shrink_photo(bytes: &[u8]) -> Result<Vec<u8>, AppError> {
    use image::{DynamicImage, ImageDecoder};
    let unreadable = || AppError::Validation(UNREADABLE_PHOTO.into());
    let reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| unreadable())?;
    let mut decoder = reader.into_decoder().map_err(|_| unreadable())?;
    let orientation = decoder.orientation().ok();
    let mut picture = DynamicImage::from_decoder(decoder).map_err(|_| unreadable())?;
    if let Some(o) = orientation {
        picture.apply_orientation(o);
    }
    let picture = on_white(&picture);
    let steps = resize_steps(picture.width(), picture.height());
    let Some(&(first_w, first_h)) = steps.first() else {
        return Err(unreadable());
    };
    // Each smaller size is drawn from the first, not from the full picture.
    let first = if (first_w, first_h) == (picture.width(), picture.height()) {
        picture
    } else {
        image::imageops::resize(&picture, first_w, first_h, image::imageops::FilterType::CatmullRom)
    };
    for (w, h) in steps {
        let sized = if (w, h) == (first.width(), first.height()) {
            first.clone()
        } else {
            image::imageops::resize(&first, w, h, image::imageops::FilterType::CatmullRom)
        };
        for quality in PHOTO_QUALITIES {
            let mut out = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut out), quality)
                .encode_image(&sized)
                .map_err(|e| AppError::Other(format!("Failed to prepare attachment: {e}")))?;
            if !out.is_empty() && out.len() as u64 <= PHOTO_TARGET_BYTES {
                return Ok(out);
            }
        }
    }
    Err(AppError::Validation(PHOTO_TOO_LARGE.into()))
}

/// The picture as RGB, its transparent parts laid over white (JPEG has no
/// transparency, and dropping alpha alone leaves them black).
fn on_white(picture: &image::DynamicImage) -> image::RgbImage {
    if !picture.color().has_alpha() {
        return picture.to_rgb8();
    }
    let rgba = picture.to_rgba8();
    image::RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [red, green, blue, alpha] = rgba.get_pixel(x, y).0;
        let alpha = u16::from(alpha);
        // channel * alpha + 255 * (255 - alpha) is at most 255 * 255, so it
        // fits in u16 and the result in u8.
        let blend = |channel: u8| -> u8 { ((u16::from(channel) * alpha + 255 * (255 - alpha)) / 255) as u8 };
        image::Rgb([blend(red), blend(green), blend(blue)])
    })
}

/// Pictures for tests of attachments.
#[cfg(test)]
pub(crate) mod test_pictures {
    use std::io::Cursor;

    /// A noisy picture, which JPEG cannot squeeze: large at high quality, like
    /// a phone photo. Deterministic, so the test sizes never drift.
    pub(crate) fn noisy(width: u32, height: u32) -> image::RgbImage {
        let mut seed: u32 = 0x1234_5678;
        image::RgbImage::from_fn(width, height, |_, _| {
            let mut next = || {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 24) as u8
            };
            image::Rgb([next(), next(), next()])
        })
    }

    pub(crate) fn jpeg(picture: &image::RgbImage, quality: u8) -> Vec<u8> {
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut out), quality)
            .encode_image(picture)
            .unwrap();
        out
    }
}

#[cfg(test)]
mod tests {
    use super::test_pictures::{jpeg, noisy};
    use super::*;

    fn refusal(r: Result<(), AppError>) -> String {
        match r {
            Err(AppError::Validation(m)) => m,
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    #[test]
    fn the_limit_is_what_the_server_takes_today() {
        assert_eq!(MAX_ATTACHMENT_BYTES, 1_000_000);
        const { assert!(PHOTO_TARGET_BYTES < MAX_ATTACHMENT_BYTES) };
        const { assert!(PHOTO_TARGET_BYTES > MAX_ATTACHMENT_BYTES / 10 * 8) };
        for copy in [TOO_LARGE, PHOTO_TOO_LARGE] {
            assert!(copy.contains("1 MB"), "{copy}");
        }
    }

    /// The screens say the limit in words and check it when a file is picked
    /// (`app/lib/ticketAttachmentHint.ts`); they must use these.
    #[test]
    fn the_screens_name_this_limit() {
        let screens = include_str!("../../../app/lib/ticketAttachmentHint.ts");
        assert_eq!(MAX_ATTACHMENT_BYTES, 1_000_000, "update ticketAttachmentHint.ts with this");
        assert!(screens.contains("TICKET_ATTACHMENT_MAX_BYTES = 1_000_000;"));
        assert_eq!(MAX_PHOTO_SOURCE_BYTES, 40 * 1024 * 1024, "update ticketAttachmentHint.ts with this");
        assert!(screens.contains("TICKET_PHOTO_MAX_SOURCE_BYTES = 40 * 1024 * 1024;"));
        assert!(screens.contains("up to 1 MB"));
    }

    #[test]
    fn a_photo_may_be_larger_as_it_is_made_smaller() {
        for name in ["LARGE-PHOTO.JPG", "too-big-over-5mb.jpg", "medium photo with spaces.jpeg", "shot.PNG"] {
            assert!(check_size(name, 10_088_545).is_ok(), "{name}");
        }
        assert_eq!(refusal(check_size("huge.jpg", MAX_PHOTO_SOURCE_BYTES + 1)), PHOTO_TOO_LARGE);
        assert_eq!(refusal(check_size("a.pdf", MAX_ATTACHMENT_BYTES + 1)), TOO_LARGE);
        assert_eq!(refusal(check_size("a.gif", MAX_ATTACHMENT_BYTES + 1)), TOO_LARGE);
        assert_eq!(refusal(check_size("a.webp", MAX_ATTACHMENT_BYTES + 1)), TOO_LARGE);
        assert!(check_size("a.pdf", MAX_ATTACHMENT_BYTES).is_ok());
    }

    #[test]
    fn resize_steps_start_at_the_cap_and_never_enlarge() {
        assert_eq!(resize_steps(4000, 2600)[0], (2560, 1664));
        assert_eq!(resize_steps(2600, 4000)[0], (1664, 2560));
        assert_eq!(resize_steps(1200, 800)[0], (1200, 800));
        let steps = resize_steps(12000, 8000);
        assert!(steps.windows(2).all(|w| w[1].0 < w[0].0), "{steps:?}");
        let last = steps.last().unwrap();
        assert!(last.0.max(last.1) >= MIN_EDGE, "{last:?}");
        assert!(resize_steps(0, 0).is_empty());
    }

    #[test]
    fn a_resized_photo_is_named_jpg() {
        assert_eq!(jpeg_name("LARGE-PHOTO.JPG"), "LARGE-PHOTO.jpg");
        assert_eq!(jpeg_name("medium photo with spaces.jpeg"), "medium photo with spaces.jpg");
        assert_eq!(jpeg_name("shot.png"), "shot.jpg");
    }

    /// `jpeg` with an EXIF block spliced in after its start marker, as a phone
    /// writes it: orientation "rotate 90" and a camera name.
    fn with_exif(plain: &[u8]) -> Vec<u8> {
        let mut tiff = vec![b'M', b'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
        tiff.extend_from_slice(b"SecretCamera GPS 51.5N 0.12W");
        let mut payload = b"Exif\0\0".to_vec();
        payload.extend_from_slice(&tiff);
        let len = u16::try_from(payload.len() + 2).unwrap().to_be_bytes();
        let mut out = vec![0xFF, 0xD8, 0xFF, 0xE1, len[0], len[1]];
        out.extend_from_slice(&payload);
        out.extend_from_slice(&plain[2..]);
        out
    }

    #[test]
    fn a_large_photo_is_made_small_enough_upright_and_without_metadata() {
        let source = with_exif(&jpeg(&noisy(1600, 800), 95));
        assert!(
            source.len() as u64 > MAX_ATTACHMENT_BYTES,
            "the source is over the limit: {}",
            source.len()
        );
        let out = shrink_photo(&source).expect("made smaller");
        assert!(out.len() as u64 <= PHOTO_TARGET_BYTES, "{}", out.len());
        assert!(!out.windows(12).any(|w| w == b"SecretCamera"), "metadata dropped");
        let back = image::load_from_memory(&out).expect("a JPEG");
        assert!(back.width().max(back.height()) <= PHOTO_MAX_EDGE);
        assert!(
            back.height() > back.width(),
            "turned the right way up: {}x{}",
            back.width(),
            back.height()
        );
    }

    #[test]
    fn a_transparent_png_is_laid_over_white() {
        let clear = image::RgbaImage::from_pixel(1600, 1000, image::Rgba([0, 0, 0, 0]));
        let mut png = Vec::new();
        image::DynamicImage::ImageRgba8(clear)
            .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let out = shrink_photo(&png).expect("made smaller");
        let back = image::load_from_memory(&out).unwrap().to_rgb8();
        let [r, g, b] = back.get_pixel(10, 10).0;
        assert!(r > 240 && g > 240 && b > 240, "white, not black: {r} {g} {b}");
    }

    #[test]
    fn a_picture_that_cannot_be_opened_says_so() {
        assert!(matches!(shrink_photo(b"not a picture"), Err(AppError::Validation(m)) if m == UNREADABLE_PHOTO));
    }

    #[test]
    fn prepare_sends_small_files_as_they_are_and_shrinks_large_photos() {
        let small = jpeg(&noisy(200, 100), 80);
        let (bytes, name) = prepare(small.clone(), "small-photo.jpg").unwrap();
        assert_eq!((bytes, name.as_str()), (small, "small-photo.jpg"));

        let large = jpeg(&noisy(1600, 1000), 95);
        assert!(large.len() as u64 > MAX_ATTACHMENT_BYTES);
        let (bytes, name) = prepare(large, "LARGE-PHOTO.JPG").unwrap();
        assert_eq!(name, "LARGE-PHOTO.jpg");
        assert!(bytes.len() as u64 <= PHOTO_TARGET_BYTES);

        let pdf = vec![b'%'; usize::try_from(MAX_ATTACHMENT_BYTES).unwrap() + 1];
        assert!(matches!(prepare(pdf, "report.pdf"), Err(AppError::Validation(m)) if m == TOO_LARGE));
    }
}
