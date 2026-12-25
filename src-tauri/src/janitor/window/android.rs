//! La page Janitor sous Android : une vue web de l'app, dessinée par JanitorPlugin.kt au-dessus de l'interface.
//! Elle garde son nom honnête de vue web : Google y refuse donc sa connexion, et l'app ne contourne pas ce refus.
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;

use super::{HIDDEN, committed, load, load_failed, load_finished, load_started, load_usable, no_page, prefill_login};
use crate::core::{emit, notify};
use crate::error::Res;
use crate::janitor::cookies::Cookie;
use crate::janitor::{auth, traffic};
use crate::phone::{call, listen};
use crate::util::Js;

/// Il n'y a qu'une page : sa poignée ne porte rien.
#[derive(Clone, Copy)]
pub struct Page;
#[derive(Default)]
struct Known {
    open: bool,
    visible: bool,
    small: bool,
    url: String,
    /// Fiches que la page est en train d'enregistrer, en attente de la réponse de Janitor.
    saves: Vec<(String, traffic::PageSave)>,
}
static KNOWN: LazyLock<Mutex<Known>> = LazyLock::new(Mutex::default);
/// Un départ de page que je n'ai pas demandé à confirmer : le site garde déjà le brouillon de son formulaire.
static LEAVING: AtomicBool = AtomicBool::new(false);

pub fn existing() -> Option<Page> {
    KNOWN.lock().open.then_some(Page)
}
pub fn is_visible() -> bool {
    KNOWN.lock().visible
}
pub fn url_of(_: &Page) -> String {
    KNOWN.lock().url.clone()
}
/// Une demande sans réponse attendue.
fn tell(command: &'static str, args: Value) {
    tauri::async_runtime::spawn(call(command, args));
}
pub fn navigate(_: &Page, url: Url) -> Res<()> {
    tell("navigate", json!({ "url": url.as_str(), "leaving": LEAVING.load(Ordering::Relaxed) }));
    Ok(())
}
pub fn reload(_: &Page) {
    tell("reload", json!({}));
}
pub fn hide(_: &Page) {
    KNOWN.lock().visible = false;
    tell("hide", json!({}));
}
pub async fn create() -> Res<Page> {
    listen().await?;
    call("open", json!({})).await?;
    KNOWN.lock().open = true;
    Ok(Page)
}
pub async fn destroy(_: &Page) -> Res<()> {
    call("destroy", json!({})).await?;
    *KNOWN.lock() = Known::default();
    load_finished();
    Ok(())
}

/// Cookies de Janitor connus d'Android, même quand la page n'est pas encore ouverte.
pub async fn saved_cookies() -> Vec<Cookie> {
    let found = call("cookies", json!({})).await.unwrap_or(Value::Null);
    found["cookies"].str().split(';').filter_map(|c| c.split_once('=')).map(|(n, v)| Cookie { name: n.trim().to_owned(), value: v.trim().to_owned(), ..Cookie::default() }).collect()
}
pub async fn cookies(_: &Page) -> Vec<Cookie> {
    saved_cookies().await
}
pub async fn remove_cookies(_: &Page, list: Vec<Cookie>) {
    let _ = call("dropCookies", json!({ "names": list.iter().map(|c| &c.name).collect::<Vec<_>>() })).await;
}
/// Android garde lui-même les cookies de la page : rien à remettre.
pub async fn set_cookies(_: &Page, _: Vec<String>) -> Res<()> {
    Ok(())
}
/// Exécute un corps de fonction asynchrone dans la page et attend le texte qu'il rend.
pub async fn run_js(_: &Page, body: String) -> Res<String> {
    match tokio::time::timeout(Duration::from_secs(60), call("run", json!({ "body": body }))).await {
        Ok(Ok(answer)) if answer["ok"] == true => Ok(answer["text"].text()),
        _ => Err(no_page()),
    }
}
/// Ajoute un script lancé avant la page, le temps de l'ouvrir. Il ne s'exécute que sur janitorai.com.
pub async fn load_with_script(_: &Page, url: &str, source: String) -> Res<()> {
    call("startScript", json!({ "source": source })).await?;
    LEAVING.store(true, Ordering::Relaxed);
    let loaded = load(url).await;
    LEAVING.store(false, Ordering::Relaxed);
    call("startScript", json!({ "source": "" })).await?;
    loaded
}

async fn present(small: bool) -> Res<()> {
    super::window().await?;
    {
        let mut known = KNOWN.lock();
        known.visible = true;
        known.small = small;
    }
    call("show", json!({ "small": small })).await.map(|_| ())
}
/// Le bas de l'écran seulement, juste pour le clic Create / Update.
pub async fn show_small() -> Res<()> {
    present(true).await
}
pub async fn show() -> Res<()> {
    present(false).await
}
/// Range la petite vue une fois la fiche acceptée. Une page que je regarde en grand reste ouverte.
pub fn hide_small() {
    let known = KNOWN.lock();
    let close = known.visible && known.small;
    drop(known);
    if close {
        hide(&Page);
    }
}

/// Ce que la vue raconte d'elle-même. Dans l'ordre où cela arrive.
pub fn heard(event: &Value) {
    let url = event["url"].str();
    match event["type"].str() {
        "started" => {
            KNOWN.lock().url = url.to_owned();
            load_started();
        }
        "committed" => committed(url, event["status"].num().unwrap_or(0.0) as u32),
        "failed" => load_failed(),
        // Le script de l'app tourne dans la page : elle peut déjà envoyer des requêtes.
        "ready" => load_usable(),
        "url" | "finished" => {
            KNOWN.lock().url = url.to_owned();
            if event["type"] == "finished" {
                load_finished();
                // Android ne prévient pas quand un cookie change : une page finie est le bon moment pour relire.
                auth::cookies_changed();
            }
            tauri::async_runtime::spawn(prefill_login());
        }
        "request" => {
            let Ok(parsed) = Url::parse(url) else { return };
            if let Some(save) = traffic::seen(event["method"].str(), &parsed, event["authorization"].as_str(), event["version"].as_str()) {
                KNOWN.lock().saves.push((url.to_owned(), save));
            }
        }
        // La page dit seulement l'adresse et le code de la réponse.
        "answered" => {
            let mut known = KNOWN.lock();
            if let Some(at) = known.saves.iter().position(|s| s.0 == url) {
                let (_, save) = known.saves.remove(at);
                drop(known);
                if matches!(event["status"].as_i64(), Some(200..300)) {
                    traffic::accepted(save);
                }
            }
        }
        // Je l'ai fermée avec son bouton ou le bouton retour.
        "hidden" => {
            KNOWN.lock().visible = false;
            HIDDEN.notify_waiters();
        }
        "gone" => {
            *KNOWN.lock() = Known::default();
            load_finished();
            notify("error", "The Janitor page stopped. Open it again from the account menu.");
        }
        "play" => emit("play", event["state"].clone()),
        _ => {}
    }
}
