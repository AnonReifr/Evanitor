//! Ma connexion à Janitor : ses cookies, son jeton, et ce que l'interface en montre.
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine;
use parking_lot::Mutex;
use serde_json::{Value, json};

use super::cookies::{self, Cookie};
use super::{client, traffic, window};
use crate::core::emit;
use crate::error::Res;
use crate::files::hash;
use crate::secrets;
use crate::settings;
use crate::util::{Js, decode, sleep};

struct State {
    status: &'static str,
    /// Cookies présents quand Janitor a répondu 401 : ils ne prouvent plus rien tant qu'ils n'ont pas changé.
    rejected: Option<String>,
    /// Session gardée dans le trousseau, lue une seule fois.
    stored: Option<Value>,
    read: bool,
    saved: String,
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State { status: "unknown", rejected: None, stored: None, read: false, saved: String::new() }));

pub fn state() -> Value {
    let profile = settings::flag("profile");
    json!({
        "status": STATE.lock().status, "blocked": client::blocked_reason(),
        "username": profile["username"].opt_text().unwrap_or_else(|| settings::text("manualUsername")), "avatarUrl": profile["avatarUrl"]
    })
}
pub fn publish() {
    emit("auth", state());
}
pub fn is_connected() -> bool {
    STATE.lock().status == "connected"
}
pub fn set_profile(profile: Value) -> Res<()> {
    settings::set_flag("profile", profile)?;
    publish();
    Ok(())
}

// ───────────── Cookies ─────────────
pub async fn stored_cookies() -> Option<Value> {
    if !STATE.lock().read {
        let found = secrets::session().await;
        let mut state = STATE.lock();
        state.read = true;
        state.stored = found;
    }
    STATE.lock().stored.clone()
}
/// Cookies de la page ; ceux du trousseau tant qu'elle n'est pas ouverte.
async fn page_cookies() -> Vec<Cookie> {
    #[cfg(target_os = "android")]
    let list = window::system::saved_cookies().await;
    #[cfg(desktop)]
    let list = match window::existing() {
        Some(win) => window::cookies(&win).await,
        None => window::system::recalled(&stored_cookies().await.unwrap_or(Value::Null).items().iter().map(Js::text).collect::<Vec<_>>()),
    };
    cookies::current(list)
}
/// Ce qui prouve ma connexion.
fn session_part(list: &[Cookie]) -> String {
    let mut kept: Vec<String> = list.iter().filter(|c| c.is_session()).map(|c| format!("{}={}", c.name, c.value)).collect();
    kept.sort();
    kept.join(";")
}
/// Range la session dans le trousseau quand elle a changé.
async fn save_session() {
    let Some(win) = window::existing() else { return };
    let list = cookies::worth_keeping(window::cookies(&win).await);
    if session_part(&list).is_empty() {
        return;
    }
    let headers: Vec<&String> = list.iter().map(|c| &c.header).filter(|h| !h.is_empty()).collect();
    let print = hash(&json!(headers).to_string());
    if std::mem::replace(&mut STATE.lock().saved, print.clone()) != print {
        secrets::save_session(&json!(headers)).await;
    }
}
pub fn cookies_changed() {
    static SOON: AtomicBool = AtomicBool::new(false);
    if SOON.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async {
        sleep(700).await;
        SOON.store(false, Ordering::SeqCst);
        if let Some(win) = window::existing() {
            cookies::tidy(&win).await;
        }
        refresh().await;
        save_session().await;
    });
}

/// « sb-…-auth-token », parfois découpé en « .0 », « .1 »… : du JSON, avec ou sans « base64- » devant.
fn token_from<'a>(cookies: impl Iterator<Item = (&'a str, &'a str)>) -> Option<String> {
    let mut parts: Vec<(u32, &str)> = cookies.filter_map(|(name, value)| {
        let (_, tail) = name.strip_prefix("sb-")?.rsplit_once("auth-token")?;
        match tail.strip_prefix('.') {
            Some(n) => n.parse().ok().map(|n| (n, value)),
            None if tail.is_empty() => Some((0, value)),
            None => None,
        }
    }).collect();
    parts.sort_by_key(|p| p.0);
    let whole: String = parts.iter().map(|p| p.1).collect();
    let text = match whole.strip_prefix("base64-") {
        Some(b64) => String::from_utf8(base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(b64.trim_end_matches('=')).ok()?).ok()?,
        None => decode(&whole),
    };
    serde_json::from_str::<Value>(&text).ok()?["access_token"].opt_text()
}
/// Prend le jeton que la page garde dans ses cookies, s'il est encore bon.
/// Rend vrai si une session existe : même avec un jeton expiré, la page va le renouveler.
pub async fn token_from_page(win: &window::Page) -> bool {
    let list = cookies::current(window::cookies(win).await);
    if let Some(token) = token_from(list.iter().map(|c| (c.name.as_str(), c.value.as_str()))) {
        let value = format!("Bearer {token}");
        if traffic::is_fresh(&value) {
            traffic::keep_auth(&value);
        }
    }
    let part = session_part(&list);
    !part.is_empty() && STATE.lock().rejected.as_deref() != Some(part.as_str())
}

// ───────────── État ─────────────
/// La suite d'une connexion : analyse et synchronisation. Branchée au démarrage.
pub static ON_CONNECTED: Mutex<Option<fn()>> = Mutex::new(None);

pub async fn refresh() -> Value {
    let part = session_part(&page_cookies().await);
    let (before, now) = {
        let mut state = STATE.lock();
        // Après un 401, seule une vraie reconnexion compte : un nouveau cookie ou un nouveau jeton.
        if !traffic::has_auth() && state.rejected.as_deref() == Some(part.as_str()) {
            drop(state);
            return self::state();
        }
        state.rejected = None;
        // Un jeton expiré se renouvelle tout seul tant que le cookie de session existe.
        let connected = !part.is_empty() || traffic::token_is_valid();
        let known = settings::flag("wasConnected").is_true();
        let before = state.status;
        state.status = if connected { "connected" } else if known { "expired" } else { "disconnected" };
        if connected && !known {
            let _ = settings::set_flag("wasConnected", json!(true));
        }
        (before, state.status)
    };
    if before != now {
        publish();
        if now == "connected" {
            if window::existing().is_some() {
                client::page_is_outdated();
            }
            if let Some(next) = *ON_CONNECTED.lock() {
                next();
            }
        }
        // Une seule ouverture par expiration : pas de fenêtre qui revient sans cesse.
        if now == "expired" {
            open_login();
        }
    }
    state()
}
fn open_login() {
    tauri::async_runtime::spawn(window::open_page("login", ""));
}
pub fn mark_expired() {
    if STATE.lock().status == "expired" {
        return;
    }
    STATE.lock().status = "expired";
    traffic::clear_auth();
    client::cancel();
    tauri::async_runtime::spawn(async {
        let part = session_part(&page_cookies().await);
        STATE.lock().rejected = Some(part);
        publish();
        let _ = window::open_page("login", "").await;
    });
}
pub async fn logout() -> Res<()> {
    client::cancel();
    window::destroy().await?;
    super::embed::close();
    traffic::clear_auth();
    secrets::forget_session().await;
    *STATE.lock() = State { status: "disconnected", rejected: None, stored: None, read: true, saved: String::new() };
    settings::set_flag("wasConnected", json!(false))?;
    settings::set_flag("profile", json!({ "username": "", "avatarUrl": null }))?;
    client::unblock();
    publish();
    Ok(())
}
/// Relit l'état chaque minute : un cookie peut expirer sans bruit.
pub fn watch() {
    tauri::async_runtime::spawn(async {
        loop {
            refresh().await;
            sleep(60_000).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn b64(text: &str) -> String {
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(text)
    }
    #[test]
    fn reads_the_token_whole_split_or_encoded() {
        let json = r#"{"access_token":"aaa.bbb.ccc","refresh_token":"x"}"#;
        let coded = format!("base64-{}", b64(json));
        let (a, b) = coded.split_at(20);
        let some = Some("aaa.bbb.ccc".to_owned());
        assert_eq!(token_from([("sb-auth-auth-token", coded.as_str())].into_iter()), some);
        assert_eq!(token_from([("sb-auth-auth-token.1", b), ("other", "x"), ("sb-auth-auth-token.0", a)].into_iter()), some);
        assert_eq!(token_from([("sb-x-auth-token", "%7B%22access_token%22%3A%22aaa.bbb.ccc%22%7D")].into_iter()), some);
        assert_eq!(token_from([("sb-x-auth-token-code-verifier", coded.as_str())].into_iter()), None);
        assert_eq!(token_from([("cf_clearance", "abc")].into_iter()), None);
    }
}
