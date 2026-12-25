//! Sauvegarde complète et privée : base et images (dossiers perso compris), sans aucun secret.
use std::io::Write;
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde_json::json;
use zip::write::SimpleFileOptions;

use crate::core::data_dir;
use crate::db;
use crate::error::{Res, app, fail};
use crate::exports::{ask_files, backup_name, download_path};
use crate::settings;
use crate::store::bots_root;
use crate::util::{heavy, new_id, now_iso};

const MARK: &str = "janitor-studio-backup.json";

/// Dossier de travail à côté des données, effacé à la fin.
pub struct Temp(pub PathBuf);
impl Temp {
    pub fn new(name: &str) -> Res<Self> {
        let dir = data_dir().join(format!("{name}-{}", new_id()));
        std::fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
/// Tous les fichiers d'un dossier, avec leur chemin relatif. Un lien vers ailleurs n'est pas suivi.
pub fn files_under(root: &Path) -> Vec<(PathBuf, String)> {
    let (mut todo, mut out) = (vec![root.to_owned()], Vec::new());
    while let Some(dir) = todo.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let (path, Ok(kind)) = (entry.path(), entry.file_type()) else { continue };
            if kind.is_dir() {
                todo.push(path);
            } else if kind.is_file() {
                let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
                out.push((path, relative));
            }
        }
    }
    out
}
pub fn copy_tree(from: &Path, to: &Path) -> Res<()> {
    std::fs::create_dir_all(to)?;
    for (path, relative) in files_under(from) {
        let target = to.join(relative);
        std::fs::create_dir_all(target.parent().expect("inside"))?;
        std::fs::copy(path, target)?;
    }
    Ok(())
}

fn write(path: &Path) -> Res<()> {
    let temp = Temp::new("backup")?;
    let copy = temp.0.join("studio.db");
    db::copy_to(&copy)?;
    let mut zip = zip::ZipWriter::new(std::fs::File::create(path)?);
    let packed = SimpleFileOptions::default().large_file(true);
    zip.start_file(MARK, packed)?;
    zip.write_all(json!({ "version": 1, "app": env!("CARGO_PKG_VERSION"), "at": now_iso() }).to_string().as_bytes())?;
    zip.start_file("studio.db", packed)?;
    std::io::copy(&mut std::fs::File::open(&copy)?, &mut zip)?;
    for (file, relative) in files_under(&bots_root()) {
        zip.start_file(format!("bots/{relative}"), packed.compression_method(zip::CompressionMethod::Stored))?;
        std::io::copy(&mut std::fs::File::open(file)?, &mut zip)?;
    }
    for (file, relative) in files_under(&crate::craft::root()) {
        zip.start_file(format!("designs/{relative}"), packed.compression_method(zip::CompressionMethod::Stored))?;
        std::io::copy(&mut std::fs::File::open(file)?, &mut zip)?;
    }
    zip.finish()?;
    Ok(())
}
pub async fn create() -> Res<String> {
    heavy(|| {
        let path = download_path(&backup_name())?;
        write(&path)?;
        crate::exports::delivered(&path)
    }).await
}

fn unzip(path: &Path, target: &Path) -> Res<()> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path)?)?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        if entry.is_dir() {
            continue;
        }
        // Une archive piégée ne doit pas pouvoir écrire hors du dossier temporaire.
        let Some(safe) = entry.enclosed_name() else { return fail("Archive refused: unsafe file path.") };
        let name = entry.name()?.into_owned();
        if name != MARK && name != "studio.db" && !name.starts_with("bots/") && !name.starts_with("designs/") {
            continue;
        }
        let out = target.join(safe);
        std::fs::create_dir_all(out.parent().expect("inside"))?;
        std::io::copy(&mut entry, &mut std::fs::File::create(out)?)?;
    }
    Ok(())
}
/// Vérifie une base venue d'ailleurs et la garde sur le dossier d'images d'ici.
pub fn check_db(path: &Path, storage: &str) -> Res<()> {
    let damaged = || app("This backup’s database is damaged. Nothing was changed.");
    let version = (|| -> rusqlite::Result<Option<i64>> {
        let db = Connection::open(path)?;
        let sound: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        db.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", ["storageDir", &json!(storage).to_string()])?;
        let version = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        db.close().map_err(|(_, e)| e)?;
        Ok((sound == "ok").then_some(version))
    })().ok().flatten().ok_or_else(damaged)?;
    if version > db::LATEST { fail("This backup comes from a newer version of the app.") } else { Ok(()) }
}
/// Remplace la base et les images. L'état actuel est gardé à côté, sous un nom daté.
pub fn replace_with(next_db: &Path, next_bots: Option<&Path>, reason: &str) -> Res<()> {
    let root = bots_root();
    let suffix = format!(".{reason}-{}", now_iso().replace([':', '.'], "-"));
    let aside = |path: &Path| PathBuf::from(format!("{}{suffix}", path.display()));
    db::with(|d| Ok(d.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))?))?;
    db::close();
    let path = db::db_path();
    std::fs::rename(&path, aside(&path))?;
    for ext in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{ext}", path.display()));
    }
    std::fs::copy(next_db, &path)?;
    if root.exists() {
        std::fs::rename(&root, aside(&root))?;
    }
    match next_bots.filter(|b| b.exists()) {
        Some(bots) => copy_tree(bots, &root)?,
        None => std::fs::create_dir_all(&root)?,
    }
    db::open()
}
fn restore_from(path: &Path) -> Res<()> {
    let temp = Temp::new("restore")?;
    unzip(path, &temp.0).map_err(|e| if e.code == "APP" { e } else { app("The archive is unreadable or incomplete.") })?;
    let next = temp.0.join("studio.db");
    if !temp.0.join(MARK).exists() || !next.exists() {
        return fail("This file isn’t an Evanitor backup.");
    }
    check_db(&next, &settings::text("storageDir"))?;
    replace_with(&next, Some(&temp.0.join("bots")), "before-restore")?;
    // Une création porte un numéro unique : celles de la sauvegarde s'ajoutent aux miennes.
    copy_tree(&temp.0.join("designs"), &crate::craft::root())
}
/// Rend vrai si une sauvegarde a été remise ; l'app redémarre alors.
pub async fn restore() -> Res<bool> {
    let Some(path) = ask_files("Choose a backup", "ZIP archive", &["zip"], false).await.into_iter().next() else { return Ok(false) };
    heavy(move || restore_from(&path)).await?;
    Ok(true)
}
