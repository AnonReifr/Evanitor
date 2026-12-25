//! La vraie page d'un site, dans l'app, où je me connecte moi-même.
//! Tensor.Art : j'y crée ma clé d'accès, l'app la prend dès qu'elle s'affiche, et tout s'oublie à la fermeture.
//! PixAI : sa clé est réservée aux abonnés, et ses conditions (4.4) ne permettent de créer que sur son site ou dans son app.
//! Mes images s'y font donc sur sa page, avec mon compte : l'app la remplit, je clique moi-même son bouton Generate, et ce que j'y télécharge arrive dans Studio.
//! L'app ne parle jamais à l'API privée d'un site et ne résout aucune vérification.
use std::collections::HashSet;
#[cfg(target_os = "linux")]
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;
use tokio::sync::Notify;

use super::online::{self, Site};
#[cfg(target_os = "linux")]
use super::gallery;
use super::{pixai, queue, tensor};
#[cfg(target_os = "linux")]
use crate::core::changed;
use crate::core::notify;
use crate::error::{Res, fail};
use crate::files::hash;
use crate::secrets;
#[cfg(target_os = "linux")]
use crate::util::merge;
use crate::util::{Js, new_id, now_ms};

#[cfg(target_os = "linux")]
#[path = "signin/linux.rs"]
pub mod view;
/// Ailleurs que sous Linux, la clé se crée dans mon navigateur et se colle ici.
#[cfg(not(target_os = "linux"))]
pub mod view {
    use super::*;
    fn none<T>() -> Res<T> { fail("Not available on this device yet.") }
    pub async fn show(_: &'static str, _: Value, _: Option<Value>) -> Res<()> { none() }
    pub async fn place(_: Value) -> Res<()> { none() }
    pub async fn hide() -> Res<()> { Ok(()) }
    pub async fn close() -> Res<()> { Ok(()) }
    pub async fn go(_: &'static str) -> Res<()> { none() }
    pub async fn run(_: String, _: u64) -> Res<String> { none() }
    pub async fn url() -> Option<String> { None }
    pub async fn is_open() -> bool { false }
    pub async fn cookies(_: &'static str) -> Vec<String> { Vec::new() }
}

pub const HERE: bool = cfg!(target_os = "linux");
const PACE: u64 = if cfg!(feature = "e2e") { 150 } else { 700 };
/// La session de PixAI, dans le trousseau seulement.
pub const SESSION: &str = "pixaiSession";
const SAVE: i64 = if cfg!(feature = "e2e") { 500 } else { 15_000 };
/// Seulement des clés entières : une clé masquée (« ak_tensor_ab**** ») n'en est pas une.
const FIND: &str = r"const text = [document.body?.innerText ?? '', ...[...document.querySelectorAll('input, textarea')].map((e) => e.value)].join('\n');
return JSON.stringify([...text.matchAll(/\bak_tensor[\w-]{12,200}(?![\w*•…-]|\.\.)/g)].map((m) => m[0]))";
const FILL: &str = include_str!("signin/pixai.js");
const STORE: &str = "return JSON.stringify(Object.fromEntries(Object.entries({ ...localStorage }).filter(([, v]) => v.length < 16000)))";

/// Ce que je veux faire sur la page de PixAI.
#[derive(Clone)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
struct Want { id: String, settings: Value, count: i64, target: Value }
#[derive(Default)]
struct Live {
    site: Option<Site>,
    /// L'interface montre la page.
    shown: bool,
    /// Une clé est là, l'app la vérifie.
    checking: bool,
    /// Empreintes des clés que Tensor.Art refuse, comme un exemple dans la page : inutile d'insister.
    refused: HashSet<String>,
    want: Option<Want>,
    filled: bool,
    /// J'ai cliqué leur bouton Generate depuis que la page est remplie.
    pressed: bool,
    /// Une LoRA cliquée a fait changer de page : l'app n'y touche plus avant que je le redemande.
    careful: bool,
    /// Pas encore connecté chez PixAI.
    guest: bool,
    missing: Value,
    saved: String,
    looked: i64,
}
static LIVE: LazyLock<Mutex<Live>> = LazyLock::new(Mutex::default);
static WAKE: Notify = Notify::const_new();

/// La page des clés que donne la documentation de Tensor.Art ; la page de création de PixAI.
const fn page(site: Site) -> &'static str {
    match site { Site::Tensor => "https://tensor.art/settings/access-key", Site::Pixai => "https://pixai.art/generator/image" }
}
/// Pour l'interface : null quand la page est fermée.
pub fn state() -> Value {
    let live = LIVE.lock();
    live.site.map_or(Value::Null, |site| json!({ "site": site.id(), "checking": live.checking, "asked": live.want.is_some(), "filled": live.filled, "guest": live.guest, "missing": if live.filled { live.missing.clone() } else { json!([]) } }))
}
pub fn open(site: Site) -> Res<()> {
    if !HERE {
        return fail("Not available on this device yet.");
    }
    *LIVE.lock() = Live { site: Some(site), ..Live::default() };
    queue::tell();
    WAKE.notify_one();
    Ok(())
}
/// Ouvre la page de PixAI et la remplit. Rien n'est demandé ni dépensé : c'est à moi de cliquer son bouton.
pub fn ask(settings: &Value, count: i64, target: &Value) -> Res<String> {
    let kept = online::pixai_settings(settings)?;
    let id = new_id();
    open(Site::Pixai)?;
    LIVE.lock().want = Some(Want { id: id.clone(), settings: kept, count: count.max(1), target: target.clone() });
    queue::tell();
    Ok(id)
}
pub fn close() {
    let site = std::mem::take(&mut *LIVE.lock()).site;
    queue::tell();
    tauri::async_runtime::spawn(async move {
        if site == Some(Site::Pixai) {
            save().await;
            // Rouverte entre-temps : elle resservira.
            if LIVE.lock().site.is_some() {
                return;
            }
        }
        let _ = view::close().await;
    });
}
/// Oublie mon compte PixAI sur cet ordinateur.
pub async fn sign_out() -> Res<()> {
    *LIVE.lock() = Live::default();
    view::close().await?;
    secrets::forget(&[SESSION]).await;
    queue::tell();
    Ok(())
}
pub async fn show(bounds: Value) -> Res<()> {
    let Some(site) = LIVE.lock().site else { return Ok(()) };
    LIVE.lock().shown = true;
    let kept = if site == Site::Pixai { Some(if view::is_open().await { Value::Null } else { secrets::page_session(SESSION).await.unwrap_or(Value::Null) }) } else { None };
    view::show(page(site), bounds, kept).await?;
    // Fermée ou cachée pendant qu'elle se préparait.
    let (open, shown) = { let live = LIVE.lock(); (live.site.is_some(), live.shown) };
    if !open { view::close().await } else if !shown { view::hide().await } else { Ok(()) }
}
pub async fn hide() -> Res<()> {
    LIVE.lock().shown = false;
    view::hide().await
}
/// Retour à la bonne page : une fois connecté, le site m'emmène parfois ailleurs. Chez PixAI, elle se remplit de nouveau.
pub async fn reload() -> Res<()> {
    let Some(site) = LIVE.lock().site else { return Ok(()) };
    if site == Site::Pixai {
        let _ = view::run("document.documentElement.dataset.jcsLeaving = 'yes'; return ''".into(), 3).await;
    }
    {
        let mut live = LIVE.lock();
        (live.filled, live.careful, live.pressed) = (false, false, false);
    }
    queue::tell();
    view::go(page(site)).await
}
fn is_theirs(site: Site, url: &str) -> bool {
    let host = |u: &str| Url::parse(u).ok().filter(|u| u.scheme() == "https").and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_owned()));
    host(url).is_some_and(|h| host(page(site)) == Some(h))
}

// ───────────── Tensor.Art : ma clé ─────────────
/// Une clé entière affichée sur leur page, pas encore essayée.
async fn seen() -> Option<String> {
    if !is_theirs(Site::Tensor, &view::url().await?) {
        return None;
    }
    let found: Vec<String> = serde_json::from_str(&view::run(FIND.into(), 3).await.ok()?).ok()?;
    let live = LIVE.lock();
    found.into_iter().find(|k| tensor::is_key(k) && !live.refused.contains(&hash(k)))
}
async fn look_for_key() {
    let Some(key) = seen().await else { return };
    LIVE.lock().checking = true;
    queue::tell();
    let done = Site::Tensor.take_key(&key).await;
    LIVE.lock().checking = false;
    match done {
        Ok(()) => {
            close();
            notify("success", "Tensor.Art is connected.");
        }
        Err(error) => {
            // Refusée, elle ne sera plus essayée ; sans réseau, si.
            if error.message.contains("refused") {
                LIVE.lock().refused.insert(hash(&key));
            }
            queue::tell();
        }
    }
}

// ───────────── PixAI : mes images sur sa page ─────────────
/// Ce que la page doit recevoir.
fn words(want: &Want, careful: bool) -> Value {
    let own = &want.settings;
    let file = |id: &Value| own["files"].items().iter().find(|f| f["name"] == *id).cloned().unwrap_or(Value::Null);
    let sdxl = pixai::has_steps(own["model"].str());
    let named = |id: &Value| file(id)["title"].opt_text().unwrap_or_else(|| id.text());
    json!({
        "id": want.id, "prompt": online::words_of(own), "negative": own["negative"].str().trim(), "model": own["model"], "title": named(&own["model"]), "count": want.count,
        "ratio": pixai::page_ratio(own), "steps": if sdxl { own["steps"].clone() } else { Value::Null }, "cfg": if sdxl { own["cfg"].clone() } else { Value::Null }, "seed": own["seed"], "careful": careful, "test": cfg!(feature = "e2e"),
        "loras": own["loras"].items().iter().filter(|l| l["on"] != false).map(|l| json!({ "title": named(&l["name"]), "strength": l["strength"], "thumb": file(&l["name"])["thumb"].str().rsplit('/').next() })).collect::<Vec<_>>()
    })
}
async fn fill() {
    let (want, careful, was) = { let live = LIVE.lock(); (live.want.clone(), live.careful, live.filled) };
    let Some(want) = want else { return };
    if !view::url().await.is_some_and(|u| is_theirs(Site::Pixai, &u)) {
        return;
    }
    let a = words(&want, careful);
    let said = view::run(format!("const a = {a}; return JSON.stringify(await (async () => {{ {FILL}\n }})())"), 25).await;
    let look: Value = said.as_deref().ok().and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null);
    let mut live = LIVE.lock();
    // Fermée ou remplacée pendant ce temps.
    if live.want.as_ref().map(|w| &w.id) != Some(&want.id) {
        return;
    }
    if look.is_null() && !was && !a["loras"].items().is_empty() {
        live.careful = true;
    }
    let filled = look["filled"].str() == want.id;
    live.pressed = filled && look["pressed"] == true;
    let guest = look["guest"] == true;
    if filled != was || guest != live.guest {
        (live.filled, live.missing, live.guest) = (filled, look["missing"].clone(), guest);
        drop(live);
        queue::tell();
    }
}
/// Range la session dans le trousseau quand elle a changé. Jamais en clair, jamais affichée.
async fn save() {
    if !view::url().await.is_some_and(|u| is_theirs(Site::Pixai, &u)) {
        return;
    }
    let cookies = view::cookies("https://pixai.art/").await;
    let store: Value = view::run(STORE.into(), 3).await.ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    if cookies.is_empty() && store.as_object().is_none_or(serde_json::Map::is_empty) {
        return;
    }
    let whole = json!({ "cookies": cookies, "store": store }).to_string();
    let print = hash(&whole);
    if whole.len() < 200_000 && std::mem::replace(&mut LIVE.lock().saved, print.clone()) != print {
        secrets::save_page_session(SESSION, &whole).await;
        queue::tell();
    }
}
/// Une image que j'ai téléchargée sur la page de PixAI.
#[cfg(target_os = "linux")]
pub async fn downloaded(path: PathBuf) {
    let read = tokio::fs::read(&path).await;
    if let Some(folder) = path.parent() {
        let _ = tokio::fs::remove_dir_all(folder).await;
    }
    let kept = match read { Ok(bytes) => keep(&bytes), Err(_) => fail("This download didn’t finish. Try again on PixAI.") };
    match kept {
        Ok(message) => {
            notify("success", message);
            changed(&["studioImages"]);
        }
        Err(error) => notify("error", error.message),
    }
}
#[cfg(target_os = "linux")]
fn keep(bytes: &[u8]) -> Res<&'static str> {
    let ext = match crate::picture::sniff(bytes) {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ if bytes.get(4..8) == Some(b"ftyp") => "mp4",
        _ => return fail("PixAI gave a file that isn’t an image. Download the images one by one."),
    };
    let size = crate::picture::decode(bytes).map(|p| (p.width(), p.height()));
    let (want, pressed) = { let live = LIVE.lock(); (live.want.clone(), live.pressed) };
    // Mes réglages ne vont qu'à une image de cette demande : j'ai pu en télécharger une ancienne.
    let ours = want.filter(|w| pressed && size.is_some_and(|s| pixai::is_page_ratio(&w.settings, s)));
    let id = new_id();
    let path = gallery::keep(&format!("pixai-{id}.{ext}"), bytes)?;
    let read = ours.as_ref().map_or_else(|| json!({ "flow": "pixai" }), |w| {
        let mut own = merge(w.settings.clone(), json!({ "flow": "pixai", "width": size.map(|s| s.0), "height": size.map(|s| s.1) }));
        // PixAI ne dit pas quelle seed va à quelle image d'une série.
        for key in if w.count > 1 { &["price", "seed"][..] } else { &["price"][..] } {
            own.as_object_mut().map(|o| o.shift_remove(*key));
        }
        own
    });
    let made = gallery::add(&path, &ours.as_ref().map_or(id, |w| w.id.clone()), size, read, "done")?;
    if let Some(target) = ours.map(|w| w.target).filter(Value::is_object) {
        gallery::use_for(made["id"].str(), target["botId"].str(), target["slot"].str())?;
        return Ok("In Studio, and in your character’s images.");
    }
    Ok("Saved in Studio.")
}
/// La page s'est arrêtée toute seule.
#[cfg(target_os = "linux")]
pub fn died() {
    let site = std::mem::take(&mut *LIVE.lock()).site;
    if let Some(site) = site {
        notify("error", if site == Site::Tensor { "Tensor.Art’s page stopped. Sign in again to open it." } else { "PixAI’s page stopped. Click Generate to open it again. An image you already asked for is in your PixAI library." });
        queue::tell();
    }
}
pub fn start() {
    tauri::async_runtime::spawn(async {
        loop {
            let site = LIVE.lock().site;
            match site {
                None => {
                    WAKE.notified().await;
                    continue;
                }
                Some(Site::Tensor) => look_for_key().await,
                Some(Site::Pixai) => {
                    fill().await;
                    if now_ms() - LIVE.lock().looked > SAVE {
                        LIVE.lock().looked = now_ms();
                        save().await;
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(PACE)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_only_their_page() {
        assert!(is_theirs(Site::Tensor, page(Site::Tensor)) && is_theirs(Site::Tensor, "https://www.tensor.art/"));
        assert!(!is_theirs(Site::Tensor, "https://tensor.art.evil.test/") && !is_theirs(Site::Tensor, "http://tensor.art/") && !is_theirs(Site::Tensor, "https://accounts.google.com/"));
        assert!(is_theirs(Site::Pixai, "https://pixai.art/fr/generator/image") && !is_theirs(Site::Pixai, "https://tensor.art/"));
    }
    #[test]
    fn says_what_the_page_needs() {
        let settings = json!({ "model": "1861558740588989558", "prompt": "a lighthouse", "tags": "best quality", "format": "16:9", "steps": 28, "cfg": 5, "seed": 7,
            "loras": [{ "name": "11", "strength": 0.8, "on": true }, { "name": "12", "strength": 1, "on": false }],
            "files": [{ "name": "1861558740588989558", "title": "Haruka v2" }, { "name": "11", "title": "Soft light", "thumb": "jcs://pixai/abc" }] });
        let a = words(&Want { id: "x".into(), settings, count: 4, target: Value::Null }, false);
        assert_eq!((a["title"].str(), a["prompt"].str(), a["ratio"].str(), a["count"].as_i64()), ("Haruka v2", "best quality,\na lighthouse", "16:9", Some(4)));
        assert_eq!(a["loras"], json!([{ "title": "Soft light", "strength": 0.8, "thumb": "abc" }]));
    }
}
