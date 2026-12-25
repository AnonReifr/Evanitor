//! Images : lecture, réduction et encodage. Toujours hors du fil de l'interface.
use image::{DynamicImage, ImageReader};

use crate::error::{Res, app};
use crate::util::heavy;

const MAX_WIDTH: u32 = 4096;
/// Côté le plus long dans l'éditeur : une image agrandie 4× y tient entière. Un téléphone a moins de mémoire.
const CANVAS: u32 = if cfg!(target_os = "android") { 4096 } else { 8192 };

pub fn sniff(bytes: &[u8]) -> &'static str {
    match bytes {
        [b'R', b'I', b'F', b'F', ..] => "image/webp",
        [0x89, ..] => "image/png",
        [0xff, ..] => "image/jpeg",
        [b'G', b'I', b'F', ..] => "image/gif",
        _ => "application/octet-stream",
    }
}
pub fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    use image::ImageDecoder;
    let mut decoder = ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().ok()?.into_decoder().ok()?;
    // Une photo de téléphone porte son sens de lecture à part.
    let orientation = decoder.orientation().ok();
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    if let Some(orientation) = orientation {
        image.apply_orientation(orientation);
    }
    Some(image)
}
fn webp(image: &DynamicImage, quality: f32) -> Vec<u8> {
    if image.color().has_alpha() {
        let rgba = image.to_rgba8();
        webp::Encoder::from_rgba(&rgba, rgba.width(), rgba.height()).encode(quality).to_vec()
    } else {
        let rgb = image.to_rgb8();
        webp::Encoder::from_rgb(&rgb, rgb.width(), rgb.height()).encode(quality).to_vec()
    }
}
/// Comme le site : WebP, qualité 95, 4096 px de large au plus.
pub async fn to_webp(name: &str, bytes: Vec<u8>) -> Res<Vec<u8>> {
    heavy(move || {
        let image = decode(&bytes)?;
        let image = if image.width() > MAX_WIDTH { image.resize(MAX_WIDTH, u32::MAX, image::imageops::FilterType::Lanczos3) } else { image };
        Some(webp(&image, 95.0))
    }).await.ok_or_else(|| app(format!("{name}: this image can’t be read.")))
}
pub async fn to_png(name: &str, bytes: Vec<u8>) -> Res<Vec<u8>> {
    heavy(move || {
        let mut out = std::io::Cursor::new(Vec::new());
        decode(&bytes)?.write_to(&mut out, image::ImageFormat::Png).ok()?;
        Some(out.into_inner())
    }).await.ok_or_else(|| app(format!("{name}: this image can’t be read.")))
}
/// Pour l'éditeur : CANVAS de côté au plus, dans un format que la vue web sait lire. Rend aussi la taille.
pub async fn for_canvas(bytes: Vec<u8>) -> Res<(Vec<u8>, u32, u32)> {
    heavy(move || {
        let image = decode(&bytes)?;
        let known = matches!(sniff(&bytes), "image/png" | "image/webp" | "image/jpeg");
        let turned = ImageReader::new(std::io::Cursor::new(&bytes)).with_guessed_format().ok()?.into_dimensions().ok()? != (image.width(), image.height());
        if known && !turned && image.width().max(image.height()) <= CANVAS {
            return Some((bytes, image.width(), image.height()));
        }
        let image = if image.width().max(image.height()) > CANVAS { image.resize(CANVAS, CANVAS, image::imageops::FilterType::Lanczos3) } else { image };
        Some((png(&image)?, image.width(), image.height()))
    }).await.ok_or_else(|| app("This image can’t be read."))
}
pub fn png(image: &DynamicImage) -> Option<Vec<u8>> {
    let mut out = std::io::Cursor::new(Vec::new());
    image.write_to(&mut out, image::ImageFormat::Png).ok()?;
    Some(out.into_inner())
}
/// Miniature d'une carte. Rend None si l'image est déjà petite ou illisible : l'original sert alors.
pub fn thumbnail(bytes: &[u8], width: u32) -> Option<Vec<u8>> {
    let image = decode(bytes)?;
    (image.width() > width).then(|| webp(&image.resize(width, u32::MAX, image::imageops::FilterType::Triangle), 82.0))
}

/// Un visage de 96 px, pour dire qui est là.
pub fn avatar(bytes: &[u8]) -> Option<Vec<u8>> {
    Some(webp(&decode(bytes)?.resize_to_fill(96, 96, image::imageops::FilterType::Triangle), 80.0))
}

/// Ajoute un morceau tEXt juste avant la fin d'un PNG (IEND, 12 octets). Le texte doit être en latin1.
pub fn add_png_text(png: &[u8], keyword: &str, value: &str) -> Option<Vec<u8>> {
    if !png.starts_with(&[0x89, b'P', b'N', b'G']) || png.len() < 20 {
        return None;
    }
    let body = [b"tEXt", keyword.as_bytes(), &[0], value.as_bytes()].concat();
    let (head, end) = png.split_at(png.len() - 12);
    Some([head, &(body.len() as u32 - 4).to_be_bytes(), &body, &crc32(&body).to_be_bytes(), end].concat())
}
fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(u32::MAX, |mut c, b| {
        c ^= u32::from(*b);
        for _ in 0..8 {
            c = if c & 1 == 1 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
        c
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample(w: u32, h: u32) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 90]))).write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }
    #[test]
    fn card_text_is_a_valid_chunk() {
        assert_eq!(crc32(b"IEND"), 0xae42_6082);
        let card = add_png_text(&sample(4, 4), "chara", "aGVsbG8=").unwrap();
        assert!(decode(&card).is_some());
        assert!(card.windows(14).any(|w| w == b"chara\0aGVsbG8="));
        assert!(add_png_text(b"GIF89a--------------------", "a", "b").is_none());
    }
    #[test]
    fn thumbnails_only_shrink() {
        let small = thumbnail(&sample(900, 1350), 400).unwrap();
        let image = decode(&small).unwrap();
        assert_eq!((image.width(), image.height(), sniff(&small)), (400, 600, "image/webp"));
        assert!(thumbnail(&sample(300, 300), 400).is_none());
    }
}
