//! Accès à l'app en cours : fenêtre, événements vers l'interface, dossiers.
use std::path::PathBuf;
use std::sync::OnceLock;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};
#[cfg(desktop)]
use tauri::WebviewWindow;

static APP: OnceLock<AppHandle> = OnceLock::new();
pub const MAIN: &str = "main";

pub fn set_app(app: AppHandle) {
    let _ = APP.set(app);
}
pub fn app() -> &'static AppHandle {
    APP.get().expect("the app is started")
}
#[cfg(desktop)]
pub fn main_window() -> Option<WebviewWindow> {
    app().get_webview_window(MAIN)
}

/// Événement vers l'interface seulement : la fenêtre Janitor n'en reçoit aucun.
pub fn emit(name: &str, payload: Value) {
    #[cfg(feature = "e2e")]
    crate::testport::event(name, &payload);
    if let Some(app) = APP.get() {
        let _ = app.emit_to(MAIN, &format!("event:{name}"), payload);
    }
}
pub fn notify(level: &str, message: impl Into<String>) {
    emit("notice", json!({ "level": level, "message": message.into() }));
}
/// Données locales modifiées : l'interface recharge ces ressources.
pub fn changed(resources: &[&str]) {
    emit("changed", json!(resources));
}

/// Dossier des données. JCS_DATA_DIR sert aux essais : ils n'écrivent jamais dans les vraies données.
pub fn data_dir() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = std::env::var_os("JCS_DATA_DIR").map(PathBuf::from).unwrap_or_else(|| app().path().app_data_dir().expect("data folder"));
        let _ = std::fs::create_dir_all(&dir);
        dir
    }).clone()
}
pub fn downloads_dir() -> PathBuf {
    match std::env::var_os("JCS_DATA_DIR") {
        Some(dir) => PathBuf::from(dir).join("downloads"),
        None => app().path().download_dir().unwrap_or_else(|_| data_dir().join("downloads")),
    }
}
