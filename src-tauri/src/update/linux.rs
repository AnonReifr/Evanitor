//! Linux : une AppImage se met à jour avec le module officiel de Tauri ; le .deb renvoie à la page GitHub.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::Value;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

use super::online;
use crate::core::app;
use crate::error::{Res, app as fault};
use crate::util::sleep;

/// Le fichier qui convient à cette app. Compilée à la main, elle ne se met pas à jour.
pub fn kind() -> Option<&'static str> {
    if std::env::var_os("APPIMAGE").is_some() {
        return Some("appimage");
    }
    tauri::process::current_binary(&app().env()).ok()?.starts_with("/usr").then_some("deb")
}
/// Les anciennes versions téléchargeaient d'avance : leur dernier fichier ne sert plus.
pub fn start() {
    if std::env::var_os("JCS_DATA_DIR").is_none() && let Ok(cache) = app().path().app_cache_dir() {
        let _ = std::fs::remove_dir_all(cache.join("update"));
    }
}
/// Ma clé, écrite comme le module de Tauri la lit (minisign).
fn minisign(key: &str) -> String {
    let key = online::bytes(key);
    let whole = [b"Ed".as_slice(), &key[..8], &key].concat();
    STANDARD.encode(format!("untrusted comment: Janitor Creator Studio\n{}\n", STANDARD.encode(whole)))
}
pub async fn install() -> Res<Value> {
    let found = online::found()?;
    if kind() == Some("deb") {
        app().opener().open_url(format!("{}/releases/tag/v{}", online::home(), found.version), None::<&str>).map_err(|_| fault("The browser didn’t open."))?;
        return Ok(Value::Null);
    }
    online::progress(Some(0));
    let done = swap().await;
    online::progress(None);
    done.map_err(|error| {
        eprintln!("Update: {error}");
        fault("The update couldn’t be installed: the download stopped, its signature is wrong, or the app’s folder can’t be written to. Your version is unchanged.")
    })?;
    if !cfg!(feature = "e2e") {
        tauri::async_runtime::spawn(async {
            sleep(300).await;
            app().restart();
        });
    }
    Ok(Value::Null)
}
/// Télécharge, vérifie la signature et la version signée, puis remplace l'AppImage. L'ancienne revient si l'écriture échoue.
async fn swap() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let from = format!("{}/releases/latest/download/latest.json", online::home()).parse()?;
    let updater = app().updater_builder().endpoints(vec![from])?.pubkey(minisign(&online::key())).build()?;
    let update = updater.check().await?.ok_or("no newer version")?;
    let mut done = 0;
    update.download_and_install(|chunk, size| {
        done += chunk as u64;
        if let Some(size) = size.filter(|s| *s > 0) {
            online::progress(Some((done * 100 / size).min(100)));
        }
    }, || {}).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    /// La même clé dans la configuration de Tauri, avec la version signée exigée.
    #[test]
    fn same_key_everywhere() {
        let conf: Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let updater = &conf["plugins"]["updater"];
        assert_eq!(updater["pubkey"].as_str(), Some(minisign(&online::key()).as_str()));
        assert_eq!(updater["endpoints"][0].as_str(), Some(format!("{}/releases/latest/download/latest.json", online::home()).as_str()));
        assert_eq!(updater["requireSignedVersion"], true);
    }
}
