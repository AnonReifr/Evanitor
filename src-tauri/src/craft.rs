//! PhotoCraft : mes créations, leurs images et mes polices. Tout reste dans le dossier de l'app.
//! designs/<id>.json, designs/<id>.webp (aperçu), designs/files/<empreinte>.<ext>, designs/fonts/<nom>.<ext>
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::{Value, json};

use crate::core::{changed, data_dir};
use crate::error::{Res, app as fault, fail};
use crate::exports;
use crate::files::hash;
use crate::janitor::client::download_image;
use crate::picture;
use crate::store::bots_root;
use crate::util::{IMAGE_EXTENSIONS, Js, decode, extension, heavy, is_uuid, now_iso, stem};

pub const LARGEST: usize = 120 * 1024 * 1024;
const FONTS: [&str; 6] = ["ttf", "otf", "woff", "woff2", "fntdata", "pptx"];

pub fn root() -> PathBuf {
    data_dir().join("designs")
}
fn folder(name: &str) -> Res<PathBuf> {
    let dir = root().join(name);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}
fn design(id: &str, ext: &str) -> Res<PathBuf> {
    if is_uuid(id) { Ok(folder("")?.join(format!("{id}.{ext}"))) } else { fail("Unknown design.") }
}
/// Le fichier derrière une adresse jcs://craft/… ; None si elle sort du dossier.
pub fn path_of(rest: &str) -> Option<PathBuf> {
    let name = decode(rest);
    let plain = !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\']);
    match name.split_once(':') {
        Some(("font", file)) if plain && FONTS.contains(&extension(file).as_str()) => Some(root().join("fonts").join(file)),
        None if plain && extension(&name) == "webp" && is_uuid(stem(&name)) => Some(root().join(&name)),
        None if plain && IMAGE_EXTENSIONS.contains(&extension(&name).as_str()) => Some(root().join("files").join(&name)),
        _ => None,
    }
}

// ───────────── Images ─────────────
/// Range une image ; la même ne prend sa place qu'une fois.
pub async fn keep(bytes: Vec<u8>) -> Res<Value> {
    if bytes.is_empty() || bytes.len() > LARGEST {
        return fail("This image can’t be used: 120 MB at most.");
    }
    let (bytes, width, height) = picture::for_canvas(bytes).await?;
    let ext = match picture::sniff(&bytes) { "image/webp" => "webp", "image/jpeg" => "jpg", _ => "png" };
    heavy(move || {
        let name = format!("{}.{ext}", crate::files::hash_bytes(&bytes));
        let path = folder("files")?.join(&name);
        if !path.exists() {
            std::fs::write(path, bytes)?;
        }
        Ok(json!({ "src": format!("jcs://craft/{name}"), "width": width, "height": height }))
    }).await
}
/// Les octets d'une image que l'interface montre déjà : une création, un bot ou ma Media Library. Jamais une image perso.
pub async fn read(src: &str) -> Res<Vec<u8>> {
    if src.starts_with("https://") {
        return download_image(src, "Image for PhotoCraft").await;
    }
    let rest = src.split_once("jcs://").or_else(|| src.split_once("jcs.localhost/")).map_or("", |(_, r)| r).split('?').next().unwrap_or("");
    let path = match rest.split_once('/') {
        Some(("craft", name)) => path_of(name),
        Some(("output", id)) => Some(crate::studio::gallery::public_path(id)?),
        Some(("bots", path)) => {
            let parts: Vec<String> = path.split('/').map(decode).collect();
            let safe = parts.len() == 3 && parts[1] == "public" && parts.iter().all(|p| !p.is_empty() && !p.starts_with('.') && !p.contains(['/', '\\']));
            safe.then(|| bots_root().join(parts.iter().collect::<PathBuf>()))
        }
        _ => None,
    };
    let Some(path) = path else { return fail("This image can’t be edited here.") };
    tokio::fs::read(path).await.map_err(|_| fault("This image is no longer on the disk."))
}
pub async fn pick() -> Res<Value> {
    let mut found = Vec::new();
    for path in exports::ask_files("Images to edit", "Images", &IMAGE_EXTENSIONS, true).await {
        found.push(keep(tokio::fs::read(path).await?).await?);
    }
    Ok(json!(found))
}

// ───────────── Créations ─────────────
pub fn list() -> Res<Vec<Value>> {
    let mut all: Vec<Value> = std::fs::read_dir(folder("")?)?.flatten().filter_map(|e| {
        let path = e.path();
        let id = path.file_stem()?.to_str()?.to_owned();
        if path.extension()? != "json" || !is_uuid(&id) {
            return None;
        }
        let doc: Value = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
        let at = std::fs::metadata(path.with_extension("webp")).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_millis());
        Some(json!({ "id": id, "name": doc["name"], "width": doc["width"], "height": doc["height"], "updatedAt": doc["updatedAt"], "thumb": at.map(|t| format!("jcs://craft/{id}.webp?v={t}")).unwrap_or_default() }))
    }).collect();
    all.sort_by(|a, b| b["updatedAt"].str().cmp(a["updatedAt"].str()));
    Ok(all)
}
pub fn get(id: &str) -> Res<Value> {
    let bytes = std::fs::read(design(id, "json")?).map_err(|_| fault("This design no longer exists."))?;
    serde_json::from_slice(&bytes).map_err(|_| fault("This design can’t be read."))
}
/// thumb : l'aperçu, en base64, déjà décodé par la route. Écrit à côté puis renommé : une coupure ne laisse pas un fichier à moitié.
pub fn save(doc: &Value, thumb: &[u8]) -> Res<()> {
    if !doc["layers"].is_array() {
        return fail("This design can’t be saved.");
    }
    let path = design(doc["id"].str(), "json")?;
    let mut doc = doc.clone();
    doc["updatedAt"] = json!(now_iso());
    let draft = path.with_extension("part");
    // Le téléphone montre les fichiers sous une autre adresse : une seule forme est gardée.
    std::fs::write(&draft, doc.to_string().replace("http://jcs.localhost/craft/", "jcs://craft/"))?;
    std::fs::rename(draft, &path)?;
    if picture::sniff(thumb) == "image/webp" || picture::sniff(thumb) == "image/png" {
        std::fs::write(path.with_extension("webp"), thumb)?;
    }
    changed(&["designs"]);
    Ok(())
}
pub fn remove(id: &str) -> Res<()> {
    for ext in ["json", "webp"] {
        let path = design(id, ext)?;
        if path.exists() {
            std::fs::remove_file(path)?;
        }
    }
    changed(&["designs"]);
    Ok(())
}
/// Au démarrage : les images qu'aucune création n'utilise plus, et vieilles d'un jour, laissent la place.
pub fn sweep() {
    let Ok(dir) = folder("files") else { return };
    let docs: String = std::fs::read_dir(root()).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "json")).filter_map(|e| std::fs::read_to_string(e.path()).ok()).collect();
    for file in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let old = file.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().unwrap_or_default() > Duration::from_secs(86_400));
        if old && !docs.contains(&*file.file_name().to_string_lossy()) {
            let _ = std::fs::remove_file(file.path());
        }
    }
}

// ───────────── Polices ─────────────
pub fn fonts() -> Res<Vec<Value>> {
    let mut all: Vec<Value> = std::fs::read_dir(folder("fonts")?)?.flatten().filter_map(|e| {
        let file = e.file_name().to_str()?.to_owned();
        Some(json!({ "name": stem(&file), "src": format!("jcs://craft/font:{}", crate::util::encode(&file)) }))
    }).collect();
    all.sort_by_key(|f| f["name"].text().to_lowercase());
    Ok(all)
}
/// Une police telle que PowerPoint et Canva la rangent (EOT) : un en-tête, puis la police, parfois masquée par 0x50.
fn unwrap_font(bytes: &[u8]) -> Option<Vec<u8>> {
    let word = |at: usize| Some(u32::from_le_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
    if matches!(bytes.get(..4)?, [0, 1, 0, 0] | b"OTTO" | b"true" | b"wOFF" | b"wOF2") {
        return Some(bytes.to_vec());
    }
    let (whole, size, flags) = (word(0)? as usize, word(4)? as usize, word(12)?);
    // 0x4 : compressée d'une façon que rien ici ne sait lire.
    if whole != bytes.len() || size > whole || flags & 0x4 != 0 {
        return None;
    }
    let mask = if flags & 0x1000_0000 != 0 { 0x50 } else { 0 };
    let font: Vec<u8> = bytes[whole - size..].iter().map(|b| b ^ mask).collect();
    matches!(font.get(..4)?, [0, 1, 0, 0] | b"OTTO" | b"true").then_some(font)
}
/// Le nom de famille écrit dans la police (table « name », entrée 1).
fn family(font: &[u8]) -> Option<String> {
    let short = |at: usize| Some(u16::from_be_bytes(font.get(at..at + 2)?.try_into().ok()?) as usize);
    let long = |at: usize| Some(u32::from_be_bytes(font.get(at..at + 4)?.try_into().ok()?) as usize);
    let table = (0..short(4)?).map(|i| 12 + i * 16).find(|at| font.get(*at..*at + 4) == Some(b"name"))?;
    let start = long(table + 8)?;
    let texts = start + short(start + 4)?;
    let mut best = None;
    for at in (0..short(start + 2)?).map(|i| start + 6 + i * 12) {
        if short(at + 6)? != 1 {
            continue;
        }
        let raw = font.get(texts + short(at + 10)?..texts + short(at + 10)? + short(at + 8)?)?;
        if short(at)? == 3 {
            return Some(char::decode_utf16(raw.as_chunks::<2>().0.iter().map(|c| u16::from_be_bytes([c[0], c[1]]))).filter_map(Result::ok).collect());
        }
        best = Some(raw.iter().map(|b| *b as char).collect());
    }
    best
}
fn keep_font(name: &str, bytes: &[u8]) -> Res<String> {
    let Some(font) = unwrap_font(bytes) else { return fail(format!("{name}: this font can’t be read.")) };
    let ext = match &font[..4] { b"OTTO" => "otf", b"wOFF" => "woff", b"wOF2" => "woff2", _ => "ttf" };
    let shown: String = family(&font).unwrap_or_else(|| stem(name).to_owned()).chars().filter(|c| c.is_alphanumeric() || " -_".contains(*c)).take(60).collect();
    let shown = if shown.trim().is_empty() { format!("Font {}", &hash(name)[..6]) } else { shown.trim().to_owned() };
    std::fs::write(folder("fonts")?.join(format!("{shown}.{ext}")), font)?;
    Ok(shown)
}
fn fonts_in(path: &Path) -> Res<Vec<String>> {
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    if extension(&name) != "pptx" {
        return Ok(vec![keep_font(&name, &std::fs::read(path)?)?]);
    }
    // Une présentation exportée de Canva porte ses polices.
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path)?).map_err(|_| fault(format!("{name}: this file can’t be read.")))?;
    let mut found = Vec::new();
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|_| fault(format!("{name}: this file can’t be read.")))?;
        let inner = entry.name().map(std::borrow::Cow::into_owned).unwrap_or_default();
        if inner.starts_with("ppt/fonts/") && inner.ends_with(".fntdata") && entry.size() < 40 * 1024 * 1024 {
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes)?;
            found.push(keep_font(&inner, &bytes)?);
        }
    }
    if found.is_empty() { fail(format!("{name}: no font inside.")) } else { Ok(found) }
}
pub async fn add_fonts() -> Res<Value> {
    let paths = exports::ask_files("Fonts to add", "Fonts, or a Canva PowerPoint export", &FONTS, true).await;
    let names = heavy(move || paths.iter().map(|p| fonts_in(p)).collect::<Res<Vec<_>>>()).await?.concat();
    if !names.is_empty() {
        changed(&["fonts"]);
    }
    Ok(json!(names))
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Une police réduite à sa table des noms.
    fn font(name: &str) -> Vec<u8> {
        let text: Vec<u8> = name.encode_utf16().flat_map(u16::to_be_bytes).collect();
        let table = [&[0, 0, 0, 1, 0, 18][..], &[0, 3, 0, 1, 4, 9, 0, 1, 0, text.len() as u8, 0, 0], &text].concat();
        [&[0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0][..], b"name", &[0; 4], &28u32.to_be_bytes(), &(table.len() as u32).to_be_bytes(), &table].concat()
    }
    #[test]
    fn reads_the_fonts_canva_exports() {
        let plain = font("Tall One");
        assert_eq!(family(&plain).unwrap(), "Tall One");
        for (flags, mask) in [(0u32, 0u8), (0x1000_0000, 0x50)] {
            let body: Vec<u8> = plain.iter().map(|b| b ^ mask).collect();
            let whole = 40 + body.len() as u32;
            let eot = [&whole.to_le_bytes()[..], &(body.len() as u32).to_le_bytes(), &[1, 0, 2, 0], &flags.to_le_bytes(), &[0; 24], &body].concat();
            assert_eq!(unwrap_font(&eot).unwrap(), plain);
        }
        assert!(unwrap_font(b"not a font at all").is_none());
    }
    #[test]
    fn addresses_stay_inside() {
        for bad in ["../studio.db", "a%2Fb.png", "%2E%2E", "font:../x.ttf", "x.json", "font:a.png", ""] {
            assert!(path_of(bad).is_none(), "{bad}");
        }
        assert!(IMAGE_EXTENSIONS.contains(&"png"));
    }
}
