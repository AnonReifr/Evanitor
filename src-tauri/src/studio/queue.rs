//! La file de Studio. Chaque image est une ligne de `studio_jobs`, envoyée à ComfyUI, suivie en direct par WebSocket et rangée une fois prête.
//! Fermer l'app n'arrête rien : à la réouverture, l'historique de ComfyUI, sinon le nom du fichier, rend les images.
use std::path::PathBuf;
use std::sync::LazyLock;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::Message;

use super::online::{self, Site};
use super::{flow, gallery, signin};
use crate::args;
use crate::comfy;
use crate::core::{changed, emit};
use crate::db;
use crate::error::{Res, fail};
use crate::settings;
use crate::store;
use crate::util::{Js, encode, heavy, js_slice, merge, new_id, now_ms, sleep};

static WAKE: Notify = Notify::const_new();
/// Ce qui bouge pendant une image ; le reste est dans la base.
#[derive(Default)]
struct Live {
    prompt: String,
    step: i64,
    steps: i64,
    /// Début de l'image, et de sa première étape comptée.
    since: i64,
    first: Option<(i64, i64)>,
    preview: Option<String>,
    /// Images d'autres que l'app, devant les miennes dans ComfyUI.
    ahead: usize,
    note: String,
    offline: bool,
}
static LIVE: LazyLock<Mutex<Live>> = LazyLock::new(Mutex::default);
/// Secondes par image, d'après la dernière.
const PACE: &str = "studioPace";
/// La file de ComfyUI ; celles des sites sont suivies à part, dans online.rs.
const OPEN: &str = "engine = 'comfy' AND status IN ('new', 'sent')";

pub fn jobs(test: &str, args: &[Value]) -> Res<Vec<Value>> {
    let rows = db::all(&format!("SELECT * FROM studio_jobs WHERE {test} ORDER BY created, group_id, position"), args)?;
    Ok(rows.into_iter().map(|mut r| {
        for key in ["settings", "target"] {
            r[key] = serde_json::from_str(r[key].str()).unwrap_or(Value::Null);
        }
        r
    }).collect())
}
fn mark(id: &str, status: &str, error: &str, detail: &str) -> Res<()> {
    db::run("UPDATE studio_jobs SET status = ?, error = ?, detail = ? WHERE id = ?", args![status, error, detail, id])?;
    Ok(())
}
pub fn tell() {
    if let Ok(state) = state() {
        emit("studio", state);
    }
}

// ───────────── Demandes ─────────────
/// Une génération : autant d'images que demandé, le même groupe, une seed chacune. Rend le numéro du groupe sans attendre ComfyUI.
/// target : { botId, slot } quand les images vont aussi dans celles d'un personnage.
pub async fn add(settings: &Value, count: i64, target: &Value) -> Res<String> {
    if target.is_object() {
        let slot = target["slot"].str();
        if slot == "perso" {
            return fail("The perso folder only accepts imported files.");
        }
        if crate::rules::SHARED["slotSpecs"][slot].is_null() {
            return fail("Unknown slot.");
        }
        store::get_bot(target["botId"].str())?;
    }
    if let Some(site) = Site::of(settings["flow"].str()) {
        return online::add(site, settings, count, target).await;
    }
    if settings["prompt"].str().trim().is_empty() {
        return fail("Write a prompt.");
    }
    let flow = flow::get(settings["flow"].opt_text().as_deref().unwrap_or(flow::DEFAULT))?;
    if !flow["map"]["image"].is_null() && settings["image"].str().is_empty() {
        return fail("Choose the image to start from.");
    }
    let group = new_id();
    // Sous 2^50 : JavaScript garde ces nombres exacts.
    let random = || (uuid::Uuid::new_v4().as_u128() % (1 << 50)) as i64;
    let fixed = settings["seed"].as_i64().filter(|s| *s >= 0);
    db::transaction(|| {
        for i in 0..count.clamp(1, 12) {
            let own = merge(settings.clone(), json!({ "flow": flow["id"], "seed": fixed.map_or_else(random, |s| s + i) }));
            db::run("INSERT INTO studio_jobs (id, group_id, position, settings, target, created) VALUES (?, ?, ?, ?, ?, ?)", args![new_id(), group, i, own.to_string(), if target.is_object() { json!(target.to_string()) } else { Value::Null }, now_ms()])?;
        }
        Ok(())
    })?;
    {
        let mut live = LIVE.lock();
        live.offline = false;
        live.note.clear();
    }
    tell();
    WAKE.notify_one();
    Ok(group)
}
/// Relance ce qui n'est pas sorti, avec les mêmes seeds. size : une taille plus petite, si la carte graphique a manqué de mémoire.
pub fn retry(group: &str, size: &Value) -> Res<()> {
    let failed = jobs("group_id = ? AND status = 'failed'", args![group])?;
    let online = failed.first().and_then(|j| Site::of(j["engine"].str()));
    if let Some(site) = online {
        site.ready()?;
    }
    for job in failed {
        let mut own = job["settings"].clone();
        if size["width"].is_number() {
            own = merge(own, json!({ "format": "custom", "width": size["width"], "height": size["height"] }));
        }
        // Le prix qu'on me demandait : relancer, c'est l'accepter.
        if own["ask"].is_number() {
            let price = own["ask"].take();
            own["price"] = price;
        }
        db::run("UPDATE studio_jobs SET status = 'new', prompt_id = NULL, error = NULL, detail = NULL, settings = ? WHERE id = ?", args![own.to_string(), job["id"]])?;
    }
    if let Some(site) = online {
        site.wake();
    } else {
        LIVE.lock().offline = false;
        WAKE.notify_one();
    }
    tell();
    Ok(())
}
pub fn forget(group: &str) -> Res<()> {
    db::run("DELETE FROM studio_jobs WHERE group_id = ? AND status = 'failed'", args![group])?;
    tell();
    Ok(())
}
/// Arrête l'image en cours, et elle seule. Rend combien d'images attendent encore : l'interface demande quoi en faire.
pub async fn cancel(group: &str) -> Res<i64> {
    if let Some(site) = jobs("group_id = ?", args![group])?.first().and_then(|j| Site::of(j["engine"].str())) {
        return online::cancel(site, group);
    }
    let current = LIVE.lock().prompt.clone();
    let mine = jobs(&format!("group_id = ? AND {OPEN}"), args![group])?;
    // Rien de lancé dans ce groupe : sa première image est celle que je veux arrêter.
    let Some(job) = mine.iter().find(|j| j["prompt_id"].str() == current && !current.is_empty()).or_else(|| mine.first()) else { return Ok(0) };
    db::run("DELETE FROM studio_jobs WHERE id = ?", args![job["id"]])?;
    if let Some(id) = job["prompt_id"].opt_text() {
        drop_from_comfy(&[id]).await;
    }
    tell();
    WAKE.notify_one();
    Ok(jobs(OPEN, &[])?.len() as i64)
}
/// Retire mes images en attente. Celles lancées depuis ComfyUI restent : la file entière n'est jamais vidée.
pub async fn clear() -> Res<()> {
    let mine = jobs(OPEN, &[])?;
    db::run(&format!("DELETE FROM studio_jobs WHERE {OPEN}"), &[])?;
    drop_from_comfy(&mine.iter().filter_map(|j| j["prompt_id"].opt_text()).collect::<Vec<_>>()).await;
    tell();
    WAKE.notify_one();
    Ok(())
}
async fn drop_from_comfy(ids: &[String]) {
    if ids.is_empty() {
        return;
    }
    let _ = comfy::tell("/queue", json!({ "delete": ids })).await;
    for id in ids {
        // Sans effet si cette image n'est pas celle en cours.
        let _ = comfy::tell("/interrupt", json!({ "prompt_id": id })).await;
    }
}

// ───────────── État ─────────────
pub fn state() -> Res<Value> {
    let live = LIVE.lock();
    let all = jobs("1 = 1", &[])?;
    let pace = settings::flag(PACE).num().unwrap_or(0.0);
    let mut groups: Vec<Value> = Vec::new();
    let mut before = live.ahead;
    for job in &all {
        let known = groups.iter_mut().find(|g| g["id"] == job["group_id"]);
        let group = match known {
            Some(g) => g,
            None => {
                groups.push(json!({ "id": job["group_id"], "engine": job["engine"], "unsent": 0, "settings": job["settings"], "botId": job["target"]["botId"], "count": 0, "waiting": 0, "failed": 0, "running": false, "position": 0, "error": "", "detail": "", "createdAt": job["created"] }));
                groups.last_mut().expect("just added")
            }
        };
        let add = |g: &mut Value, key: &str| g[key] = json!(g[key].as_i64().unwrap_or(0) + 1);
        add(group, "count");
        match job["status"].str() {
            "failed" => {
                add(group, "failed");
                if group["error"] == "" {
                    group["error"] = job["error"].clone();
                    group["detail"] = job["detail"].clone();
                }
            }
            "done" => {}
            status if job["engine"] != "comfy" => {
                add(group, "waiting");
                if status == "new" {
                    add(group, "unsent");
                }
                if Site::of(job["engine"].str()).is_some_and(|s| s.is_running(job["prompt_id"].str())) {
                    group["running"] = json!(true);
                }
            }
            _ => {
                if group["waiting"] == 0 {
                    group["position"] = json!(before);
                }
                add(group, "waiting");
                before += 1;
                if job["prompt_id"].str() == live.prompt && !live.prompt.is_empty() {
                    group["running"] = json!(true);
                }
            }
        }
    }
    let working = !live.prompt.is_empty();
    // Le rythme mesuré sur cette image ; avant la deuxième étape, celui de la dernière.
    let left = working.then(|| match live.first {
        Some((step, at)) if live.step > step => (now_ms() - at) as f64 / 1000.0 / (live.step - step) as f64 * (live.steps - live.step) as f64,
        _ => (pace - (now_ms() - live.since) as f64 / 1000.0).max(0.0),
    });
    for group in groups.iter_mut().filter(|g| g["waiting"] != 0 && g["engine"] == "comfy") {
        let others = group["waiting"].num().unwrap_or(0.0) - if group["running"] == true { 1.0 } else { 0.0 };
        let mine = if group["running"] == true { left.unwrap_or(0.0) } else { 0.0 };
        group["secondsLeft"] = if pace > 0.0 || others == 0.0 { json!((mine + others * pace).round() as i64) } else { Value::Null };
    }
    Ok(json!({
        "status": if live.offline { "offline" } else if groups.iter().any(|g| g["waiting"] != 0 && g["engine"] == "comfy") { "generating" } else { "ready" },
        "note": live.note, "groups": groups, "step": live.step, "steps": live.steps, "preview": live.preview,
        "online": online::state(), "signIn": signin::state()
    }))
}
/// Demande à ComfyUI s'il est là, sans le démarrer.
pub async fn check() -> Res<Value> {
    let there = comfy::version().await.is_ok();
    LIVE.lock().offline = !there;
    state()
}
/// Le démarre s'il est installé sur cet ordinateur, sinon dit quoi faire.
pub async fn wake() -> Res<Value> {
    let done = comfy::ping().await;
    LIVE.lock().offline = done.is_err();
    tell();
    done.and_then(|_| state())
}

// ───────────── Travail de fond ─────────────
pub fn start() {
    tauri::async_runtime::spawn(async {
        loop {
            match jobs(OPEN, &[]) {
                Ok(open) if !open.is_empty() => work().await,
                _ => {
                    calm();
                    WAKE.notified().await;
                }
            }
        }
    });
}
fn calm() {
    let mut live = LIVE.lock();
    let offline = live.offline;
    *live = Live { offline, ..Live::default() };
}
type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
async fn listen() -> Option<Socket> {
    let mut url = comfy::address().ok()?.join("/ws").ok()?;
    if url.scheme() != "http" {
        // Une adresse https suit sa progression par /history, sans aperçu.
        return None;
    }
    url.set_scheme("ws").ok()?;
    url.set_query(Some(&format!("clientId={}", comfy::CLIENT)));
    let (mut socket, _) = tokio::time::timeout(Duration::from_secs(5), tokio_tungstenite::connect_async(url.as_str())).await.ok()?.ok()?;
    let _ = socket.send(Message::text(json!({ "type": "feature_flags", "data": { "supports_preview_metadata": true } }).to_string())).await;
    Some(socket)
}
/// Envoie, écoute et range jusqu'à ce que la file soit vide ou que ComfyUI ne réponde plus.
async fn work() {
    if !send_new().await {
        return;
    }
    let mut socket = listen().await;
    let mut silent = 0;
    // Une horloge à part : des étapes très rapprochées ne la repoussent pas. Elle sonne tout de suite une première fois.
    let mut clock = tokio::time::interval(Duration::from_millis(1500));
    loop {
        let news = async {
            match socket.as_mut() {
                Some(s) => s.next().await,
                None => std::future::pending().await,
            }
        };
        let mut ask = false;
        tokio::select! {
            message = news => match message {
                Some(Ok(Message::Text(text))) => ask = heard(&serde_json::from_str(&text).unwrap_or(Value::Null)),
                Some(Ok(Message::Binary(bytes))) => picture(&bytes),
                Some(Ok(_)) => {}
                _ => {
                    socket = None;
                    ask = true;
                }
            },
            () = WAKE.notified() => {
                if !send_new().await {
                    return;
                }
                ask = true;
            }
            _ = clock.tick() => ask = true,
        }
        if !ask {
            continue;
        }
        match follow().await {
            Ok(true) => silent = 0,
            Ok(false) => return,
            // Pris par le calcul, ComfyUI peut manquer une question. Quatre de suite : il est arrêté.
            Err(_) if silent < 3 => {
                silent += 1;
                sleep(1000).await;
            }
            Err(_) => return lost(),
        }
        if socket.is_none() {
            socket = listen().await;
        }
    }
}
fn lost() {
    for job in jobs(OPEN, &[]).unwrap_or_default() {
        let _ = mark(job["id"].str(), "failed", "ComfyUI stopped before the end. Start ComfyUI, then retry.", "");
    }
    calm();
    LIVE.lock().offline = true;
    tell();
}
/// Faux si rien n'a pu partir.
async fn send_new() -> bool {
    let new = match jobs(&format!("{OPEN} AND status = 'new'"), &[]) {
        Ok(new) if !new.is_empty() => new,
        _ => return true,
    };
    LIVE.lock().note = "Waking ComfyUI…".into();
    tell();
    let awake = comfy::ping().await;
    LIVE.lock().note.clear();
    if let Err(error) = awake {
        for job in &new {
            let _ = mark(job["id"].str(), "failed", "Start ComfyUI, then retry.", &error.message);
        }
        LIVE.lock().offline = true;
        tell();
        return jobs(&format!("{OPEN} AND status = 'sent'"), &[]).is_ok_and(|j| !j.is_empty());
    }
    LIVE.lock().offline = false;
    let mut refused: Vec<String> = Vec::new();
    let mut image: Option<(String, String)> = None;
    for job in new {
        let group = job["group_id"].text();
        // Une image refusée l'est pour toute sa génération : inutile d'insister.
        if refused.contains(&group) || !still_open(job["id"].str()) {
            continue;
        }
        if let Err((message, detail)) = send(&job, &mut image).await {
            let _ = db::run(&format!("UPDATE studio_jobs SET status = 'failed', error = ?, detail = ? WHERE group_id = ? AND {OPEN}"), args![message, detail, group]);
            refused.push(group);
        }
        tell();
    }
    true
}
fn still_open(id: &str) -> bool {
    jobs(&format!("id = ? AND {OPEN}"), args![id]).is_ok_and(|j| !j.is_empty())
}
/// Le début du nom des fichiers de cette image : de quoi la retrouver même si ComfyUI a tout oublié.
fn file_mark(id: &str) -> String {
    format!("JanitorStudio/{}", id.split('-').next().unwrap_or(id))
}
async fn send(job: &Value, image: &mut Option<(String, String)>) -> Result<(), (String, String)> {
    let plain = |e: crate::error::AppError| (e.message, String::new());
    let own = &job["settings"];
    let flow = flow::get(own["flow"].str()).map_err(plain)?;
    let mut name = None;
    if !flow["map"]["image"].is_null() {
        let src = own["image"].text();
        // Une série part de la même image : une seule copie suffit.
        if image.as_ref().is_none_or(|(known, _)| *known != src) {
            let bytes = crate::craft::read(&src).await.map_err(plain)?;
            let png = heavy(move || crate::picture::decode(&bytes).and_then(|i| crate::picture::png(&i))).await.ok_or(("This image can’t be read.".to_owned(), String::new()))?;
            *image = Some((src, comfy::upload(png).await.map_err(plain)?));
        }
        name = image.as_ref().map(|(_, n)| n.clone());
    }
    let words = [own["tags"].str(), own["prompt"].str()].iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(",\n");
    let graph = flow::build(&flow, &merge(own.clone(), json!({ "prompt": words })), name.as_deref(), &file_mark(job["id"].str())).map_err(plain)?;
    // Des aperçus légers ; ce réglage ne change pas l'image.
    let answer = comfy::tell("/prompt", json!({ "prompt": graph, "client_id": comfy::CLIENT, "extra_data": { "preview_method": "auto" } })).await.map_err(plain)?;
    let Some(id) = answer["prompt_id"].opt_text() else { return Err(refusal(&answer)) };
    db::run("UPDATE studio_jobs SET prompt_id = ?, status = 'sent' WHERE id = ?", args![id, job["id"]]).map_err(plain)?;
    if !still_open(job["id"].str()) {
        // Annulée pendant l'envoi.
        drop_from_comfy(&[id]).await;
    }
    Ok(())
}
/// Pourquoi ComfyUI refuse, avec le nom exact de ce qui manque.
fn refusal(answer: &Value) -> (String, String) {
    let detail = serde_json::to_string_pretty(answer).unwrap_or_default();
    let detail = js_slice(&detail, 4000).to_owned();
    let error = &answer["error"];
    if error["type"].str().contains("missing_node_type") || error["message"].str().contains("does not exist") {
        let class = error["extra_info"]["class_type"].opt_text().or_else(|| error["message"].str().split('\'').nth(1).map(str::to_owned)).unwrap_or_else(|| error["message"].text());
        return (format!("The node “{class}” is missing from ComfyUI. Install it, then retry."), detail);
    }
    for node in answer["node_errors"].as_object().into_iter().flat_map(|n| n.values()) {
        for e in node["errors"].items() {
            let (input, value) = (e["extra_info"]["input_name"].str(), e["extra_info"]["received_value"].text());
            if e["type"] == "value_not_in_list" {
                let what = match input { "lora_name" => "The LoRA", "unet_name" | "ckpt_name" => "The model", "vae_name" => "The VAE", "clip_name" => "The text encoder", _ => "The value" };
                return (format!("{what} “{value}” is missing from ComfyUI."), detail);
            }
            if !e["message"].str().is_empty() {
                return (format!("ComfyUI refused these settings: {} ({}).", e["message"].str(), node["class_type"].str()), detail);
            }
        }
    }
    let said = error["message"].opt_text().unwrap_or_else(|| "no reason given".into());
    (format!("ComfyUI refused these settings: {said}."), detail)
}

// ───────────── En direct ─────────────
/// Vrai s'il faut aller voir où en est la file.
fn heard(event: &Value) -> bool {
    let (kind, data) = (event["type"].str(), &event["data"]);
    let prompt = data["prompt_id"].str();
    match kind {
        "execution_start" => {
            if is_mine(prompt) {
                *LIVE.lock() = Live { prompt: prompt.to_owned(), since: now_ms(), ..Live::default() };
                tell();
            }
            false
        }
        "progress" => {
            let known = LIVE.lock().prompt.clone();
            if known != prompt && !prompt.is_empty() {
                // Partie avant que l'app n'écoute : son nom dit quand même si elle est à moi.
                if !is_mine(prompt) {
                    return false;
                }
                let ahead = LIVE.lock().ahead;
                *LIVE.lock() = Live { prompt: prompt.to_owned(), since: now_ms(), ahead, ..Live::default() };
            } else if known.is_empty() {
                return false;
            }
            let mut live = LIVE.lock();
            live.step = data["value"].as_i64().unwrap_or(0);
            live.steps = data["max"].as_i64().unwrap_or(0);
            if live.first.is_none() {
                live.first = Some((live.step, now_ms()));
            }
            drop(live);
            tell();
            false
        }
        "execution_success" | "execution_error" | "execution_interrupted" => true,
        _ => false,
    }
}
fn is_mine(prompt: &str) -> bool {
    !prompt.is_empty() && jobs(&format!("prompt_id = ? AND {OPEN}"), args![prompt]).is_ok_and(|j| !j.is_empty())
}
/// Un aperçu : 1 = type puis image, 4 = longueur, texte, puis image.
fn picture(bytes: &[u8]) {
    let number = |at: usize| bytes.get(at..at + 4).map(|b| u32::from_be_bytes(b.try_into().expect("four")) as usize);
    let body = match number(0) {
        Some(1) => bytes.get(8..),
        Some(4) => number(4).and_then(|length| bytes.get(8 + length..)),
        _ => None,
    };
    let Some(body) = body.filter(|b| !b.is_empty()) else { return };
    let kind = crate::picture::sniff(body);
    if !kind.starts_with("image/") || LIVE.lock().prompt.is_empty() {
        return;
    }
    LIVE.lock().preview = Some(format!("data:{kind};base64,{}", BASE64.encode(body)));
    tell();
}

// ───────────── Fin d'une image ─────────────
/// Range ce qui est prêt. Faux quand il ne reste rien à suivre.
async fn follow() -> Res<bool> {
    let open = jobs(&format!("{OPEN} AND status = 'sent'"), &[])?;
    if open.is_empty() {
        return Ok(!jobs(OPEN, &[])?.is_empty());
    }
    let queue = comfy::read("/queue", 15).await?;
    let ids = |key: &str| -> Vec<String> {
        let mut list: Vec<(i64, String)> = queue[key].items().iter().map(|q| (q[0].as_i64().unwrap_or(0), q[1].text())).collect();
        list.sort();
        list.into_iter().map(|(_, id)| id).collect()
    };
    let (running, waiting) = (ids("queue_running"), ids("queue_pending"));
    let mine: Vec<&str> = open.iter().map(|j| j["prompt_id"].str()).collect();
    {
        let mut live = LIVE.lock();
        live.offline = false;
        // Lancée avant que l'app n'écoute : à la réouverture, par exemple.
        if let Some(now) = running.iter().find(|id| mine.contains(&id.as_str())).filter(|id| **id != live.prompt) {
            *live = Live { prompt: now.clone(), since: now_ms(), ..Live::default() };
        }
        let line: Vec<&String> = running.iter().chain(&waiting).collect();
        let first = line.iter().position(|id| mine.contains(&id.as_str())).unwrap_or(line.len());
        live.ahead = first;
    }
    for job in &open {
        let prompt = job["prompt_id"].text();
        if running.contains(&prompt) || waiting.contains(&prompt) {
            continue;
        }
        let history = comfy::read(&format!("/history/{}", encode(&prompt)), 15).await?;
        let entry = &history[&prompt];
        if entry.is_object() {
            finish(job, entry).await;
        } else if !recover(job).await {
            // Ni dans la file, ni dans l'historique, ni sur le disque. Une deuxième question laisse le temps à ComfyUI de l'écrire.
            sleep(700).await;
            let again = comfy::read(&format!("/history/{}", encode(&prompt)), 15).await?;
            if again[&prompt].is_object() {
                finish(job, &again[&prompt]).await;
            } else if still_open(job["id"].str()) {
                mark(job["id"].str(), "failed", "ComfyUI was restarted before this image. Retry to make it.", "")?;
            }
        }
        if LIVE.lock().prompt == prompt {
            let ahead = LIVE.lock().ahead;
            *LIVE.lock() = Live { ahead, ..Live::default() };
        }
    }
    tidy()?;
    tell();
    Ok(!jobs(OPEN, &[])?.is_empty())
}
/// Une génération finie quitte la file ; ses échecs y restent, avec Retry.
pub fn tidy() -> Res<()> {
    db::run("DELETE FROM studio_jobs WHERE status = 'done' AND group_id NOT IN (SELECT group_id FROM studio_jobs WHERE status <> 'done')", &[])?;
    Ok(())
}
async fn finish(job: &Value, entry: &Value) {
    if !still_open(job["id"].str()) {
        return;
    }
    let messages = entry["status"]["messages"].items();
    let of = |name: &str| messages.iter().find(|m| m[0] == name).map(|m| &m[1]);
    if of("execution_interrupted").is_some() {
        // Arrêtée depuis ComfyUI ou ici : ce n'est pas un échec.
        let _ = db::run("DELETE FROM studio_jobs WHERE id = ?", args![job["id"]]);
        return;
    }
    if entry["status"]["status_str"] == "error" {
        let error = of("execution_error").cloned().unwrap_or(Value::Null);
        let (message, detail) = failure(&error, &job["settings"]);
        let _ = mark(job["id"].str(), "failed", &message, &detail);
        return;
    }
    let seconds = of("execution_start").and_then(|s| s["timestamp"].num()).zip(of("execution_success").and_then(|s| s["timestamp"].num())).map(|(a, b)| (b - a) / 1000.0);
    if let Some(s) = seconds.filter(|s| *s > 0.5) {
        let _ = settings::set_flag(PACE, json!(s));
    }
    let files: Vec<Value> = entry["outputs"].as_object().into_iter().flat_map(|o| o.values()).flat_map(|o| ["images", "gifs", "videos"].into_iter().flat_map(|k| o[k].items())).cloned().collect();
    let last: Vec<Value> = files.iter().filter(|f| f["type"] == "output").cloned().collect();
    let files = if last.is_empty() { files } else { last };
    if files.is_empty() {
        let _ = mark(job["id"].str(), "failed", "The workflow made no image. Add a Save Image node to it.", "");
        return;
    }
    for file in files {
        match comfy::view(&file).await {
            Ok(bytes) => { receive(job, &file, bytes, seconds).await; }
            Err(error) => { let _ = mark(job["id"].str(), "failed", &error.message, ""); }
        }
    }
}
/// Son fichier, sa taille, et si elle est toute noire.
type Stored = (PathBuf, Option<(u32, u32)>, bool);
/// Range une image reçue. Toute noire, elle est marquée, et la suite de sa série s'arrête.
/// Faux si l'image d'un site, déjà payée, n'a pas pu être écrite : elle est à redemander.
pub async fn receive(job: &Value, file: &Value, bytes: Vec<u8>, seconds: Option<f64>) -> bool {
    let online = job["engine"] != "comfy";
    let name = file["filename"].text();
    let here = gallery::output().map(|o| o.join(file["subfolder"].str()).join(&name)).filter(|p| file["type"] == "output" && std::fs::metadata(p).is_ok_and(|m| m.len() == bytes.len() as u64));
    let read = merge(job["settings"].clone(), json!({ "seconds": seconds.map(|s| (s * 10.0).round() / 10.0) }));
    let stored = heavy(move || -> Res<Stored> {
        let picture = crate::picture::decode(&bytes);
        let black = !online && picture.as_ref().is_some_and(is_black);
        let path = match here { Some(path) => path, None => gallery::keep(&name, &bytes)? };
        Ok((path, picture.map(|p| (p.width(), p.height())), black))
    }).await;
    let (group, id) = (job["group_id"].text(), job["id"].text());
    if online && stored.is_err() {
        return false;
    }
    let done = stored.and_then(|(path, size, black)| {
        let made = gallery::add(&path, &group, size, read, if black { "failed" } else { "done" })?;
        if !black && job["target"].is_object() {
            let given = gallery::use_for(made["id"].str(), job["target"]["botId"].str(), job["target"]["slot"].str());
            // Le personnage a pu partir entre-temps : l'image payée est dans la galerie, un Retry la paierait encore.
            if !online {
                given?;
            }
        }
        Ok(black)
    });
    match done {
        Ok(true) => {
            let rest = jobs(&format!("group_id = ? AND id <> ? AND {OPEN}"), args![group, id]).unwrap_or_default();
            let why = "The image came out entirely black, so the rest of the series was stopped. Retry; if it happens again, restart ComfyUI.";
            let _ = mark(&id, "failed", why, "");
            for other in &rest {
                let _ = mark(other["id"].str(), "failed", why, "");
            }
            drop_from_comfy(&rest.iter().filter_map(|j| j["prompt_id"].opt_text()).collect::<Vec<_>>()).await;
        }
        Ok(false) => { let _ = mark(&id, "done", "", ""); }
        Err(error) => { let _ = mark(&id, "failed", &error.message, ""); }
    }
    changed(&["studioImages"]);
    true
}
fn is_black(image: &image::DynamicImage) -> bool {
    image.to_rgb8().as_raw().iter().all(|v| *v < 8)
}
/// ComfyUI a tout oublié, mais son fichier est peut-être là : son nom porte le numéro de l'image.
async fn recover(job: &Value) -> bool {
    let Some(root) = gallery::output() else { return false };
    let mark_ = file_mark(job["id"].str());
    let (dir, start) = mark_.split_once('/').expect("two parts");
    let found = std::fs::read_dir(root.join(dir)).into_iter().flatten().flatten().find(|f| f.file_name().to_string_lossy().starts_with(&format!("{start}_")));
    let Some(file) = found else { return false };
    let Ok(bytes) = tokio::fs::read(file.path()).await else { return false };
    receive(job, &json!({ "filename": file.file_name().to_string_lossy(), "subfolder": dir, "type": "output" }), bytes, None).await;
    true
}
/// Une erreur de ComfyUI, dite simplement.
fn failure(error: &Value, settings: &Value) -> (String, String) {
    let said = error["exception_message"].text().trim().to_owned();
    let trace: String = error["traceback"].items().iter().map(|l| l.text()).collect();
    let detail = format!("{} ({})\n{}\n\n{}", error["exception_type"].str(), error["node_type"].str(), said, js_slice(&trace, 6000));
    let low = format!("{} {said}", error["exception_type"].str()).to_lowercase();
    if low.contains("out of memory") || low.contains("outofmemory") || low.contains("allocation on device") {
        let side = |key: &str| settings[key].num().filter(|n| *n > 0.0);
        let smaller = side("width").zip(side("height")).map(|(w, h)| ((w * 0.8 / 16.0).round() as i64 * 16, (h * 0.8 / 16.0).round() as i64 * 16));
        let hint = smaller.map_or_else(|| "Pick a smaller size, then retry.".to_owned(), |(w, h)| format!("Try {w} × {h}."));
        return (format!("Your graphics card ran out of memory. {hint}"), detail);
    }
    let what = if said.is_empty() { "the generation stopped".to_owned() } else { js_slice(said.lines().next().unwrap_or(""), 200).to_owned() };
    (format!("ComfyUI stopped on “{}”: {what}", error["node_type"].str()), detail)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn says_the_exact_missing_name() {
        let lora = json!({ "error": { "type": "prompt_outputs_failed_validation", "message": "Prompt outputs failed validation" }, "node_errors": { "9": { "class_type": "LoraLoader", "errors": [{ "type": "value_not_in_list", "message": "Value not in list", "extra_info": { "input_name": "lora_name", "received_value": "gone.safetensors" } }] } } });
        assert_eq!(refusal(&lora).0, "The LoRA “gone.safetensors” is missing from ComfyUI.");
        let node = json!({ "error": { "type": "missing_node_type", "message": "Node 'X' not found.", "extra_info": { "class_type": "CLIPNegPip" } } });
        assert_eq!(refusal(&node).0, "The node “CLIPNegPip” is missing from ComfyUI. Install it, then retry.");
    }
    #[test]
    fn suggests_a_smaller_size() {
        let e = json!({ "exception_type": "torch.OutOfMemoryError", "exception_message": "HIP out of memory. Tried", "node_type": "KSampler", "traceback": ["a", "b"] });
        assert_eq!(failure(&e, &json!({ "width": 968, "height": 1296 })).0, "Your graphics card ran out of memory. Try 768 × 1040.");
        assert!(failure(&json!({ "exception_message": "Boom\nmore", "node_type": "X" }), &Value::Null).0.ends_with("Boom"));
    }
    #[test]
    fn sees_a_black_image() {
        let mut image = image::RgbImage::new(4, 4);
        assert!(is_black(&image.clone().into()));
        image.put_pixel(1, 1, image::Rgb([0, 90, 0]));
        assert!(!is_black(&image.into()));
    }
}
