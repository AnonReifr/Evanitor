//! Windows : l'app est un seul fichier .exe, sans installation, que le module de Tauri ne sait pas remplacer. Un programme ouvert
//! ne s'efface pas, mais se renomme : l'ancien s'écarte, le nouveau prend son nom, et l'ancien disparaît à l'ouverture suivante.
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::Manager;

use super::online;
use crate::core::app;
use crate::error::{Res, app as fault};
use crate::util::{heavy, sleep};

fn program() -> Option<PathBuf> {
    tauri::process::current_binary(&app().env()).ok()
}
fn aside(target: &Path) -> PathBuf {
    target.with_extension("old.exe")
}
pub fn kind() -> Option<&'static str> {
    Some("windows")
}
pub fn start() {
    let Some(old) = program().map(|p| aside(&p)) else { return };
    tauri::async_runtime::spawn(async move {
        // L'ancienne app met un instant à se fermer.
        for _ in 0..20 {
            if !old.exists() || std::fs::remove_file(&old).is_ok() { break }
            sleep(1000).await;
        }
    });
}
fn replace(target: &Path, from: &Path) -> std::io::Result<()> {
    let (next, old) = (target.with_extension("new"), aside(target));
    let done = std::fs::copy(from, &next).and_then(|_| {
        let _ = std::fs::remove_file(&old);
        // Encore là : c'est lui qui tourne, déjà écarté. Le fichier à remplacer est libre.
        if old.exists() {
            return std::fs::rename(&next, target);
        }
        std::fs::rename(target, &old)?;
        // Jamais sans programme : en cas d'échec, l'ancien reprend sa place.
        std::fs::rename(&next, target).inspect_err(|_| { let _ = std::fs::rename(&old, target); })
    });
    if done.is_err() {
        let _ = std::fs::remove_file(&next);
    }
    done
}
pub async fn install() -> Res<Value> {
    let from = online::file::get(&online::found()?).await?;
    let target = program().ok_or_else(|| fault("The app can’t find its own file."))?;
    heavy(move || replace(&target, &from).map_err(|_| fault(format!("Can’t replace {}. Move the app to a folder where you can write, then try again.", target.display())))).await?;
    if !cfg!(feature = "e2e") {
        tauri::async_runtime::spawn(async {
            sleep(300).await;
            app().restart();
        });
    }
    Ok(Value::Null)
}
