//! Ce que seul le système Android sait faire, demandé à JanitorPlugin.kt : la page Janitor, le coffre des clés, les Téléchargements.
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde_json::{Value, json};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{PluginHandle, TauriPlugin};
use tauri::{Manager, Wry};

use crate::core::app;
use crate::error::{Res, app as fault};
use crate::janitor::window;
use crate::util::Js;

static PLUGIN: OnceLock<PluginHandle<Wry>> = OnceLock::new();

pub fn plugin() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("phone").setup(|_, api| {
        let plugin = api.register_android_plugin("app.janitorcreator.studio", "JanitorPlugin")?;
        let _ = PLUGIN.set(plugin);
        Ok(())
    }).build()
}
fn handle() -> Res<&'static PluginHandle<Wry>> {
    PLUGIN.get().ok_or_else(|| fault("The app isn’t ready yet."))
}
/// Demande et attend la réponse, sans bloquer.
pub async fn call(command: &str, args: Value) -> Res<Value> {
    handle()?.run_mobile_plugin_async(command, args).await.map_err(|e| fault(e.to_string()))
}
/// Demande en bloquant : jamais depuis le fil de l'interface.
pub fn ask(command: &str, args: Value) -> Res<Value> {
    handle()?.run_mobile_plugin(command, args).map_err(|e| fault(e.to_string()))
}
/// Branche les nouvelles de la page Janitor. À faire avant de l'ouvrir.
pub async fn listen() -> Res<()> {
    static DONE: tokio::sync::OnceCell<()> = tokio::sync::OnceCell::const_new();
    DONE.get_or_try_init(|| async {
        let events = Channel::<Value>::new(|body| {
            if let InvokeResponseBody::Json(text) = body && let Ok(event) = serde_json::from_str::<Value>(&text) {
                window::system::heard(&event);
            }
            Ok(())
        });
        call("listen", json!({ "events": events })).await.map(|_| ())
    }).await.copied()
}

/// Les fichiers choisis n'ont pas de chemin sur Android : ils sont copiés dans le cache de l'app, sous leur vrai nom.
pub async fn picked_files(picked: &[tauri_plugin_dialog::FilePath]) -> Vec<PathBuf> {
    let dir = app().path().app_cache_dir().map(|d| d.join("picked")).unwrap_or_default();
    // Les choix précédents ont déjà été importés.
    let _ = std::fs::remove_dir_all(&dir);
    let mut out = Vec::new();
    for (i, file) in picked.iter().enumerate() {
        let into = dir.join(i.to_string());
        let _ = std::fs::create_dir_all(&into);
        if let Ok(found) = call("copyPicked", json!({ "uri": file.to_string(), "dir": into })).await {
            out.push(PathBuf::from(found["path"].str()));
        }
    }
    out
}
/// Range un fichier prêt dans les Téléchargements du téléphone et efface la copie de travail.
pub fn to_downloads(path: &Path) -> Res<String> {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let saved = ask("saveDownload", json!({ "path": path, "name": name, "mime": crate::util::mime_of(&name) }))?;
    let _ = std::fs::remove_file(path);
    Ok(saved["shown"].text())
}
