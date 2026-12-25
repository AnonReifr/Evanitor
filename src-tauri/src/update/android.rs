//! Téléphone : l'APK de la Release, vérifié, puis confié à l'installateur d'Android.
use serde_json::{Value, json};
use tauri::Manager;

use super::online;
use crate::core::app;
use crate::error::Res;
use crate::phone;
use crate::util::heavy;

pub fn kind() -> Option<&'static str> {
    Some("apk")
}
/// L'APK téléchargé reste : Android efface la copie qu'il reçoit, même si je refuse l'installation.
pub async fn install() -> Res<Value> {
    let path = online::file::get(&online::found()?).await?;
    let copy = app().path().app_cache_dir()?.join("update.apk");
    let into = copy.clone();
    heavy(move || std::fs::copy(path, into)).await?;
    // Même app, même clé de signature, version plus récente : sinon Android n'en entend jamais parler.
    phone::call("checkUpdate", json!({ "path": copy })).await?;
    phone::call("commitUpdate", json!({})).await
}
