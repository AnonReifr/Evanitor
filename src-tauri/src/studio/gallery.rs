//! Mes images : le dossier output de ComfyUI, lu sans rien y changer, et celles reçues quand ce dossier n'est pas ici (téléphone).
use std::collections::HashMap;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;
use serde_json::{Value, json};

use super::meta;
use crate::args;
use crate::core::{app, changed, data_dir};
use crate::db;
use crate::error::{Res, app as fault, fail};
use crate::files::hash;
use crate::store;
use crate::util::{IMAGE_EXTENSIONS, Js, extension, now_ms};

const VIDEOS: [&str; 3] = ["mp4", "webm", "mov"];
const TABLE: db::Table = db::Table {
    name: "studio_images",
    columns: &["id", "path", "folder", "groupId", "kind", "width", "height", "bytes", "at", "meta", "status", "perso", "own"],
    json: &["meta"], bool: &["perso", "own"],
};
/// Le dossier de ComfyUI quand il est sur cet ordinateur.
pub fn output() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        let here = crate::comfy::address().is_ok_and(|u| matches!(u.host_str(), Some("127.0.0.1" | "localhost")));
        crate::comfy_pc::output_dir().filter(|d| here && d.is_dir())
    }
    #[cfg(not(target_os = "linux"))]
    None
}
fn own() -> PathBuf {
    data_dir().join("studio")
}
/// Une image « perso » ne devient jamais publique, ici comme dans mes personnages.
fn is_perso(relative: &Path) -> bool {
    relative.components().any(|c| c.as_os_str().to_string_lossy().to_lowercase().contains("perso"))
}
fn is_video(path: &Path) -> bool {
    VIDEOS.contains(&extension(&path.to_string_lossy()).as_str())
}
fn at_of(meta: &std::fs::Metadata) -> i64 {
    meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

// ───────────── Lecture du dossier ─────────────
fn walk(dir: &Path, found: &mut Vec<(PathBuf, i64, i64)>, depth: u8) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let (Ok(kind), name) = (entry.file_type(), entry.file_name()) else { continue };
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        if kind.is_dir() && depth < 8 {
            walk(&entry.path(), found, depth + 1);
        } else if kind.is_file() {
            let ext = extension(&name.to_string_lossy());
            if (IMAGE_EXTENSIONS.contains(&ext.as_str()) || VIDEOS.contains(&ext.as_str())) && let Ok(meta) = entry.metadata() {
                found.push((entry.path(), at_of(&meta), meta.len() as i64));
            }
        }
    }
}
/// Taille et réglages, sans décoder l'image.
fn look(path: &Path) -> (Option<u32>, Option<u32>, Value) {
    let png = std::fs::File::open(path).ok().and_then(|f| meta::chunks(BufReader::new(f)));
    if let Some((w, h, found)) = png {
        let (read, unknown) = meta::from_chunks(&found).unwrap_or((json!({}), Vec::new()));
        return (Some(w), Some(h), if unknown.is_empty() { read } else { crate::util::merge(read, json!({ "unknown": unknown })) });
    }
    let size = (!is_video(path)).then(|| image::image_dimensions(path).ok()).flatten();
    (size.map(|s| s.0), size.map(|s| s.1), json!({}))
}
/// Met la liste à jour : seulement les fichiers nouveaux, changés ou disparus. Rend vrai si quelque chose a bougé.
pub fn scan() -> Res<bool> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock();
    let mut roots: Vec<PathBuf> = output().into_iter().collect();
    roots.push(own());
    let mut known: HashMap<String, (i64, i64)> = db::all("SELECT path, at, bytes FROM studio_images", &[])?.iter().map(|r| (r["path"].text(), (r["at"].as_i64().unwrap_or(0), r["bytes"].as_i64().unwrap_or(0)))).collect();
    let mut fresh = Vec::new();
    for root in &roots {
        let mut files = Vec::new();
        walk(root, &mut files, 0);
        for (path, at, bytes) in files {
            if known.remove(&*path.to_string_lossy()) != Some((at, bytes)) {
                fresh.push((root.clone(), path, at, bytes));
            }
        }
    }
    // Un disque débranché n'efface pas ma liste : seuls les fichiers absents d'un dossier présent partent.
    let gone: Vec<String> = known.into_keys().filter(|p| roots.iter().any(|r| r.is_dir() && Path::new(p).starts_with(r)) && !Path::new(p).exists()).collect();
    let moved = !fresh.is_empty() || !gone.is_empty();
    for part in fresh.chunks(200) {
        // Lus avant d'ouvrir la base : l'interface peut s'en servir pendant ce temps.
        let rows: Vec<Value> = part.iter().map(|(root, path, at, bytes)| {
            let relative = path.strip_prefix(root).unwrap_or(path);
            let (width, height, read) = look(path);
            let day = at / 86_400_000;
            let dir = relative.parent().unwrap_or(Path::new("")).to_string_lossy().into_owned();
            let id = hash(&path.to_string_lossy());
            // Lancées à la suite dans ComfyUI avec le même prompt : une seule génération.
            let group = read["prompt"].opt_text().map_or_else(|| id.clone(), |p| hash(&format!("{dir}|{day}|{p}")));
            json!({ "id": id, "path": path.to_string_lossy(), "folder": relative.components().next().filter(|_| !dir.is_empty()).map(|c| c.as_os_str().to_string_lossy()).unwrap_or_default(), "groupId": group,
                "kind": if is_video(path) { "video" } else { "image" }, "width": width, "height": height, "bytes": bytes, "at": at, "meta": read, "perso": is_perso(relative) })
        }).collect();
        db::transaction(|| {
            for row in rows {
                // Une image de l'app garde ses réglages exacts et sa génération.
                if db::one("SELECT 1 FROM studio_images WHERE id = ?", args![row["id"]])?.is_some() {
                    TABLE.patch(row["id"].str(), &row, |c| matches!(c, "width" | "height" | "bytes" | "at"))?;
                } else {
                    TABLE.insert(&row)?;
                }
            }
            Ok(())
        })?;
    }
    for path in gone {
        db::run("DELETE FROM studio_images WHERE path = ?", args![path])?;
    }
    Ok(moved)
}
/// Lit le dossier à part, et prévient si la liste a changé.
pub fn refresh() {
    tauri::async_runtime::spawn_blocking(|| {
        if scan().unwrap_or(false) {
            changed(&["studioImages"]);
        }
    });
}

// ───────────── Liste ─────────────
fn shown(row: &Value) -> Value {
    let mut item = TABLE.read(row);
    let path = PathBuf::from(item["path"].str());
    item["file"] = json!(path.file_name().map(|n| n.to_string_lossy()));
    item["src"] = json!(format!("jcs://output/{}", item["id"].str()));
    item.as_object_mut().expect("object").shift_remove("path");
    item
}
/// query : kind, folder, words, perso, before (date de la dernière génération reçue).
pub fn list(query: &Value) -> Res<Value> {
    let (mut test, mut args) = (vec!["1 = 1"], Vec::new());
    if query["perso"] != true {
        test.push("perso = 0");
    }
    for (key, sql) in [("kind", "kind = ?"), ("folder", "folder = ?")] {
        if let Some(value) = query[key].opt_text() {
            test.push(sql);
            args.push(json!(value));
        }
    }
    for word in query["words"].str().split_whitespace() {
        let like = json!(format!("%{}%", word.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_")));
        test.push("(meta LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')");
        args.extend([like.clone(), like]);
    }
    let test = test.join(" AND ");
    let total = db::one(&format!("SELECT COUNT(*) AS n FROM studio_images WHERE {test}"), &args)?.map_or(json!(0), |r| r["n"].clone());
    let before = query["before"].as_i64().unwrap_or(i64::MAX);
    let mut group_args = args.clone();
    group_args.push(json!(before));
    let groups = db::all(&format!("SELECT group_id, MAX(at) AS last FROM studio_images WHERE {test} GROUP BY group_id HAVING last < ? ORDER BY last DESC LIMIT 60"), &group_args)?;
    let mut out = Vec::new();
    for group in &groups {
        let mut one = args.clone();
        one.push(group["group_id"].clone());
        let items: Vec<Value> = db::all(&format!("SELECT * FROM studio_images WHERE {test} AND group_id = ? ORDER BY at, path"), &one)?.iter().map(shown).collect();
        out.push(json!({ "id": group["group_id"], "at": group["last"], "items": items }));
    }
    let next = (groups.len() == 60).then(|| groups[59]["last"].clone());
    let folders: Vec<Value> = db::all(&format!("SELECT folder AS name, COUNT(*) AS count FROM studio_images WHERE folder <> ''{} GROUP BY folder ORDER BY MAX(at) DESC", if query["perso"] == true { "" } else { " AND perso = 0" }), &[])?;
    Ok(json!({ "groups": out, "next": next, "total": total, "folders": folders, "root": output() }))
}
fn row(id: &str) -> Res<Value> {
    db::one("SELECT * FROM studio_images WHERE id = ?", args![id])?.map(|r| TABLE.read(&r)).ok_or_else(|| fault("This image is no longer in the gallery."))
}
/// Le fichier d'une image de la liste. Seul un numéro circule : aucune adresse ne peut sortir du dossier.
pub fn path_of(id: &str) -> Option<PathBuf> {
    row(id).ok().map(|r| PathBuf::from(r["path"].str()))
}
/// Pour un usage hors de la galerie : jamais une image perso.
pub fn public_path(id: &str) -> Res<PathBuf> {
    let image = row(id)?;
    if image["perso"] == true {
        return fail("A perso image stays in its folder: it can’t be used or edited elsewhere.");
    }
    if image["kind"] != "image" {
        return fail("This works with images only.");
    }
    Ok(image["path"].str().into())
}

// ───────────── Actions ─────────────
pub fn add(path: &Path, group: &str, size: Option<(u32, u32)>, read: Value, status: &str) -> Res<Value> {
    let file = std::fs::metadata(path)?;
    let root = output().filter(|r| path.starts_with(r)).unwrap_or_else(own);
    let relative = path.strip_prefix(&root).unwrap_or(path);
    let id = hash(&path.to_string_lossy());
    let folder = relative.components().next().filter(|_| relative.components().count() > 1).map(|c| c.as_os_str().to_string_lossy().into_owned()).unwrap_or_default();
    db::run("DELETE FROM studio_images WHERE id = ?", args![id])?;
    TABLE.insert(&json!({ "id": id, "path": path.to_string_lossy(), "folder": folder, "groupId": group, "kind": if is_video(path) { "video" } else { "image" }, "width": size.map(|s| s.0), "height": size.map(|s| s.1),
        "bytes": file.len(), "at": at_of(&file), "meta": read, "status": status, "perso": false, "own": true }))?;
    row(&id)
}
/// Un fichier dont le dossier de ComfyUI n'est pas ici : gardé par l'app.
pub fn keep(name: &str, bytes: &[u8]) -> Res<PathBuf> {
    std::fs::create_dir_all(own())?;
    let path = own().join(format!("{}-{}", now_ms(), hash(name).split_at(8).0)).with_extension(extension(name));
    std::fs::write(&path, bytes)?;
    Ok(path)
}
/// La corbeille de Windows.
#[cfg(windows)]
fn recycle(path: &Path) -> Res<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::UI::Shell::{FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW};
    // Une liste de chemins, close par deux zéros.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    let mut ask = SHFILEOPSTRUCTW { wFunc: FO_DELETE, pFrom: windows::core::PCWSTR(from.as_ptr()), fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT).0 as u16, ..Default::default() };
    // SAFETY : la liste vit jusqu'à la fin de l'appel.
    let refused = unsafe { SHFileOperationW(&mut ask) } != 0 || ask.fAnyOperationsAborted.as_bool();
    if refused { Err(fault("The Recycle Bin refused this file. Nothing was deleted.")) } else { Ok(()) }
}
/// Le fichier va à la corbeille du système : rien n'est perdu si je me suis trompé.
pub fn remove(id: &str) -> Res<()> {
    let path = PathBuf::from(row(id)?["path"].str());
    if path.exists() {
        #[cfg(target_os = "linux")]
        {
            use gtk::gio::prelude::FileExt;
            gtk::gio::File::for_path(&path).trash(gtk::gio::Cancellable::NONE).map_err(|_| fault("The system trash refused this file. Nothing was deleted."))?;
        }
        #[cfg(windows)]
        recycle(&path)?;
        #[cfg(target_os = "android")]
        std::fs::remove_file(&path)?;
    }
    db::run("DELETE FROM studio_images WHERE id = ?", args![id])?;
    changed(&["studioImages"]);
    Ok(())
}
pub fn download(id: &str) -> Res<String> {
    let image = row(id)?;
    if image["perso"] == true {
        return fail("A perso image stays in its folder.");
    }
    let from = PathBuf::from(image["path"].str());
    let to = crate::exports::download_path(&from.file_name().unwrap_or_default().to_string_lossy())?;
    std::fs::copy(&from, &to)?;
    crate::exports::delivered(&to)
}
pub fn open_folder(id: &str) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    let path = PathBuf::from(row(id)?["path"].str());
    app().opener().reveal_item_in_dir(path).map_err(|_| fault("Can’t open the folder in your file manager."))
}
/// Une vidéo s'ouvre dans le lecteur du système.
pub fn play(id: &str) -> Res<()> {
    use tauri_plugin_opener::OpenerExt;
    app().opener().open_path(row(id)?["path"].str(), None::<&str>).map_err(|_| fault("No player opened this video."))
}
/// Copie l'image dans celles d'un personnage.
pub fn use_for(id: &str, bot_id: &str, slot: &str) -> Res<String> {
    if slot == "perso" || crate::rules::SHARED["slotSpecs"][slot].is_null() {
        return fail("Choose a public image type.");
    }
    let from = public_path(id)?;
    let read = row(id)?["meta"].clone();
    let folder = store::get_bot(bot_id)?["folder"].text();
    let name = store::free_image_name(&folder, slot, &extension(&from.to_string_lossy()))?;
    std::fs::copy(&from, store::image_dir(&folder, false).join(&name))?;
    let made = store::add_image(bot_id, slot, &name, json!({ "prompt": read["prompt"].str(), "meta": bot_meta(&read) }))?;
    changed(&["images"]);
    Ok(made)
}
/// Les réglages comme la page Images d'un personnage les garde.
pub fn bot_meta(read: &Value) -> Value {
    let mut out = json!({ "loras": read["loras"].items().iter().filter(|l| l["on"] != false).map(|l| json!({ "name": l["name"], "strength": l["strength"] })).collect::<Vec<_>>() });
    for (to, from) in [("checkpoint", "model"), ("steps", "steps"), ("sampler", "sampler"), ("scheduler", "scheduler"), ("seed", "seed"), ("negative", "negative"), ("width", "width"), ("height", "height")] {
        if !read[from].is_null() {
            out[to] = read[from].clone();
        }
    }
    out
}
