//! Premier démarrage : reprend les données de l'ancienne version. Ses fichiers sont seulement lus, jamais modifiés ni effacés.
//! Les clés et la connexion n'y sont pas : elles étaient chiffrées pour l'ancienne app, je les donne de nouveau.
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::{Value, json};

use crate::backup::{check_db, files_under};
use crate::core::{changed, data_dir, notify};
use crate::db;
use crate::error::Res;
use crate::util::{Js, heavy};

/// Copie de sa base telle que je l'ai trouvée, gardée à côté de la nouvelle.
const KEPT: &str = "before-import";
/// Présent tant que les images ne sont pas toutes copiées : une copie interrompue reprend au démarrage suivant.
const PENDING: &str = "import-images.json";

fn old_dir() -> Option<PathBuf> {
    #[cfg(feature = "e2e")]
    if let Some(dir) = std::env::var_os("JCS_IMPORT_DIR") {
        return Some(dir.into());
    }
    if !cfg!(target_os = "linux") || std::env::var_os("JCS_DATA_DIR").is_some() {
        return None;
    }
    use tauri::Manager;
    crate::core::app().path().config_dir().ok().map(|d| d.join("janitor-creator-studio"))
}
/// Copie la base. À appeler avant de l'ouvrir. Rend faux s'il n'y a rien à reprendre.
pub fn database() -> Res<bool> {
    let target = db::db_path();
    match old_dir().filter(|d| !target.exists() && d.join("studio.db").exists()) {
        Some(old) => copy_database(&old, &data_dir(), &target).map(|()| true),
        None => Ok(false),
    }
}
fn copy_database(old: &Path, data: &Path, target: &Path) -> Res<()> {
    let kept = data.join(KEPT);
    std::fs::create_dir_all(&kept)?;
    let work = data.join("studio.db.import");
    for ext in ["", "-wal"] {
        let from = old.join(format!("studio.db{ext}"));
        let to = PathBuf::from(format!("{}{ext}", work.display()));
        let _ = std::fs::remove_file(&to);
        if from.exists() {
            std::fs::copy(&from, kept.join(format!("studio.db{ext}")))?;
            std::fs::copy(&from, to)?;
        }
    }
    let images = {
        let db = Connection::open(&work)?;
        let stored: Option<String> = db.query_row("SELECT value FROM settings WHERE key = 'storageDir'", [], |r| r.get(0)).ok();
        stored.and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v.opt_text()).map_or_else(|| old.to_owned(), PathBuf::from).join("bots")
    };
    // Les images sont copiées dans le dossier de cette app : effacer un bot ici ne touche pas l'original.
    check_db(&work, "")?;
    let _ = std::fs::remove_file(format!("{}-wal", work.display()));
    let _ = std::fs::remove_file(format!("{}-shm", work.display()));
    std::fs::write(data.join(PENDING), json!({ "bots": images, "cache": old.join("cache") }).to_string())?;
    std::fs::rename(work, target)?;
    Ok(())
}
fn copy_missing(from: &Path, to: &Path) -> Res<()> {
    for (path, relative) in files_under(from) {
        let target = to.join(relative);
        let size = |p: &Path| std::fs::metadata(p).map(|m| m.len()).ok();
        if size(&target) == size(&path) {
            continue;
        }
        std::fs::create_dir_all(target.parent().expect("inside"))?;
        std::fs::copy(path, target)?;
    }
    Ok(())
}
/// Copie les images en arrière-plan : l'app est déjà utilisable.
pub async fn images() {
    let file = data_dir().join(PENDING);
    let Some(plan) = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else { return };
    let copied = heavy(move || {
        copy_missing(Path::new(plan["bots"].str()), &data_dir().join("bots"))?;
        copy_missing(Path::new(plan["cache"].str()), &data_dir().join("cache"))?;
        std::fs::remove_file(file)?;
        Ok(())
    }).await;
    changed(&["bots", "images"]);
    match copied {
        Ok(()) => notify("success", "Your bots, images and settings from the previous version are here. Sign in to Janitor again, and add your keys in Settings > AI."),
        Err(crate::error::AppError { message, .. }) => notify("warning", format!("Some images from the previous version weren’t copied yet. The app tries again at the next start. {message}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copies_an_unfinished_database_and_leaves_the_original_alone() {
        let root = std::env::temp_dir().join(format!("jcs-import-{}", crate::util::new_id()));
        let (old, data) = (root.join("old"), root.join("new"));
        std::fs::create_dir_all(old.join("bots/a/public")).unwrap();
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(old.join("bots/a/public/x.webp"), "x").unwrap();
        // L'ancienne app est encore ouverte : ses dernières écritures sont dans le journal, pas dans la base.
        let live = Connection::open(old.join("studio.db")).unwrap();
        db::prepare(&live).unwrap();
        live.execute("INSERT INTO settings (key, value) VALUES ('timezone', '\"Asia/Tokyo\"')", []).unwrap();
        let before = files_under(&old).len();
        copy_database(&old, &data, &data.join("studio.db")).unwrap();
        let copy = Connection::open(data.join("studio.db")).unwrap();
        let read = |key: &str| copy.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get::<_, String>(0)).unwrap();
        assert_eq!((read("timezone").as_str(), read("storageDir").as_str()), ("\"Asia/Tokyo\"", "\"\""));
        assert!(data.join(KEPT).join("studio.db").exists() && data.join(PENDING).exists());
        copy_missing(&old.join("bots"), &data.join("bots")).unwrap();
        assert!(data.join("bots/a/public/x.webp").exists());
        assert_eq!(files_under(&old).len(), before);
        let _ = std::fs::remove_dir_all(root);
    }
}
