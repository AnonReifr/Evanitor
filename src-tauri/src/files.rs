//! Protocole jcs:// — jcs://bots/<dossier>/<public|perso>/<fichier>, jcs://craft/<fichier>, jcs://output/<numéro>, jcs://model/<empreinte>, jcs://pixai/<miniature>, jcs://cache/<empreinte>, jcs://page/<numéro>.
//! « ?w=400 » rend une miniature WebP, gardée sur le disque.
use std::path::{Component, Path, PathBuf};

use parking_lot::Mutex;
use sha2::{Digest, Sha256};
use tauri::http::{Response, StatusCode, header};

use crate::core::data_dir;
use crate::picture;
use crate::store;
use crate::util::{IMAGE_EXTENSIONS, decode, extension, mime_of};

pub fn cache_dir() -> PathBuf {
    data_dir().join("cache")
}
pub fn hash(text: &str) -> String {
    hash_bytes(text.as_bytes())
}
pub fn hash_bytes(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().take(16).map(|b| format!("{b:02x}")).collect()
}

// ───────────── Pages perso des créateurs ─────────────
static PAGES: Mutex<(u64, Vec<(u64, String)>)> = Mutex::new((0, Vec::new()));
pub const FRAME_PAGE: &str = "jcs://page/";
/// Garde les quatre dernières pages ; rend l'adresse d'un document isolé.
pub fn frame_page(html: String) -> String {
    let mut pages = PAGES.lock();
    pages.0 += 1;
    let id = pages.0;
    pages.1.push((id, html));
    if pages.1.len() > 4 {
        pages.1.remove(0);
    }
    format!("{FRAME_PAGE}{id}")
}
/// Images, polices et styles des créateurs, jamais de script, de formulaire ni de cadre.
const PAGE_POLICY: &str = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https:; font-src https: data:; base-uri 'none'; form-action 'none'; sandbox";

fn answer(status: StatusCode, kind: &str, cache: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder().status(status).header(header::CONTENT_TYPE, kind).header(header::CACHE_CONTROL, cache).header("x-content-type-options", "nosniff")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").body(body).expect("valid response")
}
fn missing() -> Response<Vec<u8>> {
    answer(StatusCode::NOT_FOUND, "text/plain", "no-store", Vec::new())
}

/// host et path : Linux donne « bots » et « /… » ; Android donne « jcs.localhost » et « /bots/… ».
pub fn serve(host: &str, path: &str, query: &str) -> Response<Vec<u8>> {
    let whole = if host == "jcs.localhost" || host == "localhost" { path.trim_start_matches('/').to_owned() } else { format!("{host}{path}") };
    let (kind, rest) = whole.split_once('/').unwrap_or((&whole, ""));
    let width = query.split('&').find_map(|p| p.strip_prefix("w=")).and_then(|w| w.parse::<u32>().ok()).filter(|w| (16..=1600).contains(w));
    match kind {
        "page" => {
            let html = rest.parse::<u64>().ok().and_then(|id| PAGES.lock().1.iter().find(|p| p.0 == id).map(|p| p.1.clone()));
            let Some(html) = html else { return missing() };
            let mut res = answer(StatusCode::OK, "text/html; charset=utf-8", "no-store", html.into_bytes());
            res.headers_mut().insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(PAGE_POLICY));
            res.headers_mut().insert(header::REFERRER_POLICY, header::HeaderValue::from_static("no-referrer"));
            res
        }
        "cache" if rest.len() == 32 && rest.bytes().all(|b| b.is_ascii_hexdigit()) => image(&cache_dir().join(rest), width),
        "craft" => match crate::craft::path_of(rest) {
            Some(path) if rest.starts_with("font:") => std::fs::read(path).map_or_else(|_| missing(), |bytes| answer(StatusCode::OK, "font/ttf", "no-cache", bytes)),
            Some(path) => image(&path, width),
            None => missing(),
        },
        "output" => crate::studio::gallery::path_of(rest).map_or_else(missing, |path| image(&path, width)),
        "model" => crate::studio::catalog::picture(rest).map_or_else(missing, |path| image(&path, width)),
        "pixai" => crate::studio::pixai::thumb(rest).map_or_else(missing, |path| image(&path, width)),
        "bots" => {
            let relative: PathBuf = rest.split('/').map(decode).collect();
            // Un nom qui remonte ou qui repart de la racine ne sort jamais du dossier.
            let safe = relative.components().all(|c| matches!(c, Component::Normal(_))) && IMAGE_EXTENSIONS.contains(&extension(&relative.to_string_lossy()).as_str());
            if safe { image(&store::bots_root().join(relative), width) } else { missing() }
        }
        _ => missing(),
    }
}
fn image(path: &Path, width: Option<u32>) -> Response<Vec<u8>> {
    if let Some(small) = width.and_then(|w| thumbnail(path, w)) {
        return answer(StatusCode::OK, "image/webp", "no-cache", small);
    }
    let Ok(bytes) = std::fs::read(path) else { return missing() };
    let kind = match mime_of(&path.to_string_lossy()) {
        "application/octet-stream" => picture::sniff(&bytes),
        known => known,
    };
    answer(StatusCode::OK, kind, "no-cache", bytes)
}
/// Miniature déjà faite, ou fabriquée maintenant. Le nom porte la date du fichier : une image changée en a une nouvelle.
fn thumbnail(path: &Path, width: u32) -> Option<Vec<u8>> {
    let meta = std::fs::metadata(path).ok()?;
    let at = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis();
    let dir = cache_dir().join("thumbs");
    let file = dir.join(format!("{}.webp", hash(&format!("{}|{at}|{}|{width}", path.display(), meta.len()))));
    if let Ok(bytes) = std::fs::read(&file) {
        return Some(bytes).filter(|b| !b.is_empty());
    }
    let small = picture::thumbnail(&std::fs::read(path).ok()?, width);
    let _ = std::fs::create_dir_all(&dir);
    // Vide = l'original est déjà assez petit : on ne le recalcule pas à chaque affichage.
    let _ = std::fs::write(&file, small.as_deref().unwrap_or_default());
    small
}
