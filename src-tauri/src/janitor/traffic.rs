//! Ce que la page Janitor envoie et reçoit d'elle-même. Rien n'est modifié ni rejoué ici.
//! - garde en mémoire vive l'en-tête Authorization de la page, jamais écrit sur le disque ;
//! - en mode Découverte, note méthode, adresse et extrait réduit des réponses.
use std::collections::HashMap;
use std::sync::LazyLock;

use base64::Engine;
use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;
use tokio::sync::broadcast;

use super::auth;
use crate::args;
use crate::db::{all, one, run};
use crate::error::Res;
use crate::rules::endpoints::{is_sensitive_key, shrink_text};
use crate::util::{Js, encode, is_uuid, new_id, now_iso, now_ms};

#[derive(Default)]
struct State {
    authorization: Option<String>,
    app_version: Option<String>,
    own: HashMap<String, usize>,
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(Mutex::default);

/// Enregistrement d'une fiche fait par la page elle-même et accepté par Janitor. id : None pour une création.
#[derive(Clone, Debug)]
pub struct PageSave {
    pub id: Option<String>,
}
pub static SAVES: LazyLock<broadcast::Sender<PageSave>> = LazyLock::new(|| broadcast::channel(16).0);

fn page_save(method: &str, url: &Url) -> Option<PageSave> {
    let path = url.path().trim_end_matches('/');
    match (method, path.strip_prefix("/hampter/characters")?) {
        ("POST", "") => Some(PageSave { id: None }),
        ("PATCH", rest) => rest.strip_prefix('/').filter(|id| is_uuid(id)).map(|id| PageSave { id: Some(id.to_lowercase()) }),
        _ => None,
    }
}

// ───────────── Jeton ─────────────
pub fn has_auth() -> bool {
    STATE.lock().authorization.is_some()
}
pub fn auth_headers() -> Value {
    let state = STATE.lock();
    let mut out = json!({});
    if let Some(a) = &state.authorization {
        out["authorization"] = json!(a);
    }
    if let Some(v) = &state.app_version {
        out["x-app-version"] = json!(v);
    }
    out
}
pub fn clear_auth() {
    STATE.lock().authorization = None;
}
/// Rend vrai si le jeton est nouveau.
pub fn keep_auth(value: &str) -> bool {
    let mut state = STATE.lock();
    let fresh = value.len() > 8 && value[..7].eq_ignore_ascii_case("bearer ") && state.authorization.as_deref() != Some(value);
    if fresh {
        state.authorization = Some(value.to_owned());
    }
    fresh
}
/// Expiration d'un jeton (« Bearer … ») en millisecondes, si c'est un JWT.
fn expiry(authorization: &str) -> Option<i64> {
    let payload = authorization.get(7..)?.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice::<Value>(&bytes).ok()?["exp"].as_i64().map(|s| s * 1000)
}
fn lasts(authorization: &str, ms: i64) -> bool {
    expiry(authorization).is_none_or(|at| at > now_ms() + ms)
}
pub fn token_is_valid() -> bool {
    STATE.lock().authorization.as_deref().is_some_and(|a| lasts(a, 0))
}
/// Encore bon le temps d'une requête.
pub fn is_fresh(authorization: &str) -> bool {
    lasts(authorization, 20_000)
}
pub fn has_fresh_auth() -> bool {
    STATE.lock().authorization.as_deref().is_some_and(is_fresh)
}

// ───────────── Requêtes de l'app ─────────────
/// Tant qu'il existe, cette requête est la nôtre : elle n'est ni notée ni prise pour un geste de la page.
pub struct Own(String);
pub fn mark_own(method: &str, url: &str) -> Own {
    let key = format!("{method} {}", Url::parse(url).map_or_else(|_| url.to_owned(), |u| u.to_string()));
    *STATE.lock().own.entry(key.clone()).or_default() += 1;
    Own(key)
}
fn done(key: &str) {
    let mut state = STATE.lock();
    if let Some(n) = state.own.get_mut(key) {
        *n -= 1;
        if *n == 0 {
            state.own.remove(key);
        }
    }
}
impl Drop for Own {
    fn drop(&mut self) {
        // WebView2 annonce parfois une réponse après l'avoir donnée au script : la marque reste un peu.
        #[cfg(windows)]
        {
            let key = std::mem::take(&mut self.0);
            tauri::async_runtime::spawn(async move {
                crate::util::sleep(2000).await;
                done(&key);
            });
        }
        #[cfg(not(windows))]
        done(&self.0);
    }
}
fn is_own(method: &str, url: &Url) -> bool {
    STATE.lock().own.contains_key(&format!("{method} {url}"))
}

/// Une requête que la page envoie à Janitor. Rend l'enregistrement de fiche qu'elle contient, s'il ne vient pas de l'app.
pub fn seen(method: &str, url: &Url, authorization: Option<&str>, version: Option<&str>) -> Option<PageSave> {
    if let Some(version) = version {
        STATE.lock().app_version = Some(version.to_owned());
    }
    if authorization.is_some_and(keep_auth) {
        tauri::async_runtime::spawn(auth::refresh());
    }
    if is_own(method, url) { None } else { page_save(method, url) }
}
pub fn accepted(save: PageSave) {
    let _ = SAVES.send(save);
}
/// Appelé par WebKit pour chaque ressource que la page demande.
#[cfg(target_os = "linux")]
pub fn observe(resource: &webkit2gtk::WebResource, request: &webkit2gtk::URIRequest) {
    use webkit2gtk::{URIRequestExt, URIResponseExt, WebResourceExt};
    let Some(url) = request.uri().and_then(|u| Url::parse(&u).ok()).filter(crate::util::is_janitor) else { return };
    let method = request.http_method().map_or_else(|| "GET".to_owned(), |m| m.to_string());
    let header = |name: &str| request.http_headers().and_then(|h| h.one(name)).map(|v| v.to_string());
    let Some(save) = seen(&method, &url, header("authorization").as_deref(), header("x-app-version").as_deref()) else { return };
    resource.connect_finished(move |resource| {
        if resource.response().is_some_and(|r| matches!(r.status_code(), 200..300)) {
            accepted(save.clone());
        }
    });
}

// ───────────── Découverte ─────────────
/// Retire de l'adresse les paramètres qui ressemblent à un secret.
fn clean_url(url: &Url) -> String {
    let mut out = url.clone();
    out.set_fragment(None);
    if url.query().is_some() {
        let query: Vec<String> = url.query_pairs().map(|(k, v)| format!("{}={}", encode(&k), if is_sensitive_key(&k) { "masked".into() } else { encode(&v) })).collect();
        out.set_query(Some(&query.join("&")));
    }
    out.to_string()
}
fn note(method: &str, url: &Url, status: i64, context: &str) -> Res<String> {
    let clean = clean_url(url);
    let id = match one("SELECT id FROM discovery WHERE method = ? AND url = ?", args![method, clean])? {
        Some(row) => {
            run("UPDATE discovery SET at = ?, status = ?, context = ? WHERE id = ?", args![now_iso(), status, context, row["id"]])?;
            row["id"].text()
        }
        None => {
            let id = new_id();
            run("INSERT INTO discovery (id, at, method, url, request_body, context, status) VALUES (?,?,?,?,?,?,?)", args![id, now_iso(), method, clean, "", context, status])?;
            id
        }
    };
    Ok(id)
}
/// Note une lecture que l'analyse a faite elle-même, avec sa réponse réduite.
pub fn record_read(step: &str, url: &str, status: i64, text: &str) -> Res<()> {
    if let Ok(url) = Url::parse(url) {
        save_sample(&note("GET", &url, status, step)?, text)?;
    }
    Ok(())
}
pub fn records() -> Res<Vec<Value>> {
    all("SELECT id, at, method, url, status, request_body AS requestBody, sample, context FROM discovery ORDER BY at DESC", &[])
}
pub fn save_sample(id: &str, text: &str) -> Res<()> {
    run("UPDATE discovery SET sample = ? WHERE id = ?", args![shrink_text(text), id]).map(|_| ())
}
pub fn clear_records() -> Res<()> {
    run("DELETE FROM discovery", &[])?;
    Ok(())
}
/// Une base importée peut venir d'une version qui gardait la clé d'un proxy dans ses extraits : ils sont masqués.
pub fn mask_old_records() -> Res<()> {
    for r in records()? {
        if is_sensitive_key(&format!("{}{}", r["sample"].str(), r["requestBody"].str())) {
            let shrink = |key: &str| if r[key].str().is_empty() { String::new() } else { shrink_text(r[key].str()) };
            run("UPDATE discovery SET sample = ?, request_body = ? WHERE id = ?", args![shrink("sample"), shrink("requestBody"), r["id"]])?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_page_save_is_a_page_save() {
        let is = |m: &str, u: &str| page_save(m, &Url::parse(u).unwrap()).map(|s| s.id);
        let id = "11111111-1111-4111-8111-111111111111";
        assert_eq!(is("POST", "https://janitorai.com/hampter/characters"), Some(None));
        assert_eq!(is("PATCH", &format!("https://janitorai.com/hampter/characters/{id}")), Some(Some(id.into())));
        assert_eq!(is("GET", "https://janitorai.com/hampter/characters"), None);
        assert_eq!(is("POST", &format!("https://janitorai.com/hampter/characters/{id}/publish")), None);
    }
    #[test]
    fn secrets_leave_the_address() {
        let clean = clean_url(&Url::parse("https://janitorai.com/x?api_key=abc&page=2#top").unwrap());
        assert_eq!(clean, "https://janitorai.com/x?api_key=masked&page=2");
    }
}
