//! ComfyUI, sur cette machine ou mon réseau local seulement.
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;

#[cfg(target_os = "linux")]
use crate::core::emit;
use crate::error::{AppError, Res, app, fail};
use crate::janitor::client::Stop;
use crate::net;
use crate::rules::images::{last_workflow, workflow_info};
use crate::settings;
use crate::util::{Js, encode, is_private_host};
#[cfg(desktop)]
use crate::util::{js_slice, now_ms, sleep};

/// La génération en cours, et l'image que ComfyUI prépare pour elle.
static RUNNING: Mutex<Option<Stop>> = Mutex::new(None);
static CURRENT: Mutex<Option<String>> = Mutex::new(None);
/// Signe les demandes de l'app : ses propres images ne passent pas pour mon dernier workflow.
pub const CLIENT: &str = "janitor-creator-studio";

pub fn comfy_error(message: impl Into<String>) -> AppError {
    AppError::new(message, "COMFY")
}
fn cancelled() -> AppError {
    AppError::new("Generation cancelled.", "CANCELLED")
}
pub fn address() -> Res<Url> {
    let url = Url::parse(settings::text("comfyUrl").trim()).map_err(|_| app("Invalid ComfyUI address."))?;
    if !matches!(url.scheme(), "http" | "https") || !url.host_str().is_some_and(is_private_host) {
        return fail("ComfyUI must run on your computer or your local network.");
    }
    Ok(url)
}
async fn call(path: &str, body: Option<Value>, seconds: u64) -> Res<reqwest::Response> {
    until_stop(ask(path, body, seconds)).await
}
async fn post(path: &str, body: Option<(String, Vec<u8>)>, seconds: u64) -> Res<reqwest::Response> {
    until_stop(send(path, body, seconds)).await
}
/// La même demande, que le Stop de PhotoCraft n'arrête pas : la file de Studio a son propre Cancel.
pub async fn ask(path: &str, body: Option<Value>, seconds: u64) -> Res<reqwest::Response> {
    send(path, body.map(|data| ("application/json".to_owned(), data.to_string().into_bytes())), seconds).await
}
async fn send(path: &str, body: Option<(String, Vec<u8>)>, seconds: u64) -> Res<reqwest::Response> {
    let url = address()?.join(path).map_err(|_| app("Invalid ComfyUI address."))?;
    let origin = url.origin().ascii_serialization();
    let req = match body {
        Some((kind, data)) => net::STRICT.post(url).header("content-type", kind).body(data),
        None => net::STRICT.get(url),
    };
    req.timeout(Duration::from_secs(seconds)).send().await.map_err(|_| comfy_error(format!("ComfyUI isn’t answering at {origin}. Start it, or fix the address in Settings > ComfyUI.")))
}
/// Null si la réponse n'est pas du JSON.
pub async fn read(path: &str, seconds: u64) -> Res<Value> {
    Ok(body(ask(path, None, seconds).await?).await)
}
pub async fn tell(path: &str, data: Value) -> Res<Value> {
    Ok(body(ask(path, Some(data), 20).await?).await)
}
/// Attend un travail, sauf si je clique Stop avant.
pub async fn until_stop<T>(work: impl Future<Output = Res<T>>) -> Res<T> {
    let stop = RUNNING.lock().clone();
    match stop {
        Some(stop) => tokio::select! { () = stop.wait() => Err(cancelled()), done = work => done },
        None => work.await,
    }
}
#[cfg(desktop)]
pub async fn json(path: &str) -> Res<Value> {
    Ok(body(call(path, None, 20).await?).await)
}
/// Dépose une image dans le dossier temporaire de ComfyUI, qu'il vide lui-même. Rend le nom que LoadImage attend.
pub async fn upload(png: Vec<u8>) -> Res<String> {
    let mark = format!("jcs{}", uuid::Uuid::new_v4().simple());
    let field = |name: &str, value: &str| format!("--{mark}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n");
    let head = format!("{}{}--{mark}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{mark}.png\"\r\nContent-Type: image/png\r\n\r\n", field("type", "temp"), field("overwrite", "true"));
    let form = [head.as_bytes(), &png, format!("\r\n--{mark}--\r\n").as_bytes()].concat();
    let answer = body(post("/upload/image", Some((format!("multipart/form-data; boundary={mark}"), form)), 60).await?).await;
    match answer["name"].opt_text() {
        Some(name) => Ok(format!("{name} [temp]")),
        None => Err(comfy_error("ComfyUI refused the image.")),
    }
}
/// Lance un workflow et rend ses images.
#[cfg(desktop)]
pub async fn run(graph: Value) -> Res<Vec<Vec<u8>>> {
    let stop = RUNNING.lock().clone().unwrap_or_default();
    let mut found = Vec::new();
    for file in queue(graph, &stop).await? {
        found.push(view(&file).await?);
    }
    Ok(found)
}
#[cfg(desktop)]
async fn queue(graph: Value, stop: &Stop) -> Res<Vec<Value>> {
    let queued = body(call("/prompt", Some(json!({ "prompt": graph, "client_id": CLIENT })), 15).await?).await;
    let Some(id) = queued["prompt_id"].opt_text() else { return Err(comfy_error(refusal(&queued))) };
    *CURRENT.lock() = Some(id.clone());
    wait(&id, stop).await
}
pub async fn view(file: &Value) -> Res<Vec<u8>> {
    let lost = |_| comfy_error("ComfyUI didn’t return the image.");
    let query = ["filename", "subfolder", "type"].map(|k| format!("{k}={}", encode(file[k].str()))).join("&");
    let res = ask(&format!("/view?{query}"), None, 60).await?.error_for_status().map_err(lost)?;
    Ok(res.bytes().await.map_err(lost)?.to_vec())
}
async fn body(res: reqwest::Response) -> Value {
    res.bytes().await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)
}
/// ComfyUI répond ; s'il est installé sur ce PC et fermé, l'app le démarre et attend qu'il soit prêt.
pub async fn ping() -> Res<String> {
    let first = version().await;
    #[cfg(target_os = "linux")]
    if first.as_ref().is_err_and(|e| e.code == "COMFY") {
        static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _one = ONE.lock().await;
        let url = address()?;
        if !matches!(url.host_str(), Some("127.0.0.1" | "localhost")) || !crate::comfy_pc::start(url.port_or_known_default().unwrap_or(8188))? {
            return first;
        }
        emit("comfy", json!({ "botId": "", "done": 0, "total": 0, "message": "Starting ComfyUI…" }));
        let limit = now_ms() + 3 * 60_000;
        while now_ms() < limit {
            if let Ok(found) = version().await {
                return Ok(found);
            }
            if let Some(last) = crate::comfy_pc::failure() {
                return Err(comfy_error(format!("ComfyUI didn’t start. It said: {}", js_slice(&last, 300))));
            }
            if RUNNING.lock().as_ref().is_some_and(Stop::is_set) {
                return Err(cancelled());
            }
            sleep(500).await;
        }
        return Err(comfy_error("ComfyUI is taking more than 3 minutes to start. Open it yourself to see why."));
    }
    first
}
pub async fn version() -> Res<String> {
    let data = body(ask("/system_stats", None, 8).await?).await;
    if !data["system"].is_object() {
        return Err(comfy_error("This address answers, but it isn’t ComfyUI."));
    }
    Ok(data["system"]["comfyui_version"].opt_text().unwrap_or_else(|| "unknown version".into()))
}
pub fn cancel() {
    // Lu avant l'arrêt : la génération l'efface en s'arrêtant, et ComfyUI continuerait pour rien.
    let current = CURRENT.lock().take();
    if let Some(stop) = RUNNING.lock().take() {
        stop.stop();
        // Seulement l'image de l'app : celles que j'ai lancées dans ComfyUI continuent.
        if let Some(id) = current {
            tauri::async_runtime::spawn(async move {
                let _ = call("/queue", Some(json!({ "delete": [id] })), 15).await;
                let _ = call("/interrupt", Some(json!({ "prompt_id": id })), 15).await;
            });
        }
    }
}
/// Le workflow à utiliser, et d'où il vient : mon fichier importé, sinon le dernier que j'ai lancé dans ComfyUI, sinon « Bleh ».
pub async fn workflow() -> (String, &'static str) {
    let imported = settings::text("comfyWorkflow");
    if !imported.is_empty() {
        return (imported, "file");
    }
    if let Ok(res) = call("/history?max_items=40", None, 5).await && let Some(found) = last_workflow(&body(res).await, CLIENT) {
        // Gardé : ComfyUI oublie son historique en se fermant.
        let _ = settings::set_flag("comfyLast", json!(found));
        return (found, "comfyui");
    }
    match settings::flag("comfyLast").opt_text() {
        Some(kept) => (kept, "comfyui"),
        None => (crate::studio::flow::built_in(), "built-in"),
    }
}
pub async fn info() -> Value {
    let (text, source) = workflow().await;
    let mut info = workflow_info(&text);
    info["source"] = json!(source);
    info
}
/// Pourquoi ComfyUI refuse : le nœud et la valeur qui manquent.
#[cfg(desktop)]
fn refusal(answer: &Value) -> String {
    let detail = answer["node_errors"].as_object().into_iter().flat_map(|n| n.values()).find_map(|n| {
        let e = n["errors"].items().first()?;
        Some(format!("{}: {} {}", n["class_type"].str(), e["message"].str(), js_slice(e["details"].str(), 200)))
    });
    format!("ComfyUI rejects the workflow. {}", detail.unwrap_or_else(|| answer["error"]["message"].text())).trim().to_owned()
}

#[cfg(desktop)]
pub struct Turn;
#[cfg(desktop)]
impl Drop for Turn {
    fn drop(&mut self) {
        *RUNNING.lock() = None;
        *CURRENT.lock() = None;
    }
}
/// Un seul travail à la fois pour la carte graphique. Le tour se rend tout seul, même après une erreur.
#[cfg(desktop)]
pub fn take_turn() -> Res<Turn> {
    let mut running = RUNNING.lock();
    if running.is_some() {
        return fail("ComfyUI is already working for the app. Wait for the end, or press Stop.");
    }
    *running = Some(Stop::default());
    Ok(Turn)
}
#[cfg(desktop)]
async fn wait(id: &str, stop: &Stop) -> Res<Vec<Value>> {
    let limit = now_ms() + 15 * 60_000;
    let mut silent = 0;
    while now_ms() < limit {
        if stop.is_set() {
            return Err(cancelled());
        }
        // Pris par le calcul, ComfyUI peut manquer une question : quatre de suite, il est vraiment arrêté.
        let history = match call(&format!("/history/{}", encode(id)), None, 15).await {
            Ok(res) => body(res).await,
            Err(e) if e.code == "CANCELLED" || silent >= 3 => return Err(e),
            Err(_) => {
                silent += 1;
                sleep(2000).await;
                continue;
            }
        };
        silent = 0;
        let entry = &history[id];
        if entry["status"]["status_str"] == "error" {
            let detail = entry["status"]["messages"].items().iter().find(|m| m[0] == "execution_error").map(|m| m[1]["exception_message"].text().trim().to_owned()).filter(|t| !t.is_empty());
            return Err(comfy_error(format!("ComfyUI error: {}.", detail.as_deref().map_or("generation interrupted", |d| js_slice(d, 300)))));
        }
        if let Some(outputs) = entry["outputs"].as_object() {
            let images: Vec<Value> = outputs.values().flat_map(|o| o["images"].items()).cloned().collect();
            if images.is_empty() {
                return Err(comfy_error("The workflow produced no image. Add a Save Image node."));
            }
            let last: Vec<Value> = images.iter().filter(|i| i["type"] == "output").cloned().collect();
            return Ok(if last.is_empty() { images } else { last });
        }
        sleep(1000).await;
    }
    Err(comfy_error("ComfyUI took more than 15 minutes. Generation dropped."))
}

// ───────────── Mon téléphone ─────────────
/// L'adresse de cet ordinateur sur mon réseau. Rien n'est envoyé : le système dit seulement par où il passerait.
pub fn lan_ip() -> Option<std::net::Ipv4Addr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    match socket.local_addr().ok()?.ip() {
        std::net::IpAddr::V4(ip) if ip.is_private() => Some(ip),
        _ => None,
    }
}
/// on : partagé avec mon réseau. url : ce que le téléphone doit appeler. own : l'app a démarré ComfyUI elle-même.
pub fn sharing() -> Value {
    #[cfg(target_os = "linux")]
    let own = crate::comfy_pc::is_own();
    #[cfg(not(target_os = "linux"))]
    let own = false;
    let port = address().ok().and_then(|u| u.port_or_known_default()).unwrap_or(8188);
    let ip = lan_ip();
    json!({
        "on": settings::get()["comfyLan"] == true, "own": own, "port": port, "url": ip.map(|ip| format!("http://{ip}:{port}")),
        "network": ip.map(|ip| { let [a, b, c, _] = ip.octets(); format!("{a}.{b}.{c}.0/24") })
    })
}
/// Ouvre ou ferme ComfyUI à mon réseau. Celui que l'app a démarré est relancé avec ce choix ; celui que j'ai ouvert n'est pas touché.
pub async fn share(on: bool) -> Res<Value> {
    settings::set(&json!({ "comfyLan": on }))?;
    #[cfg(target_os = "linux")]
    if crate::comfy_pc::is_own() {
        if crate::studio::queue::state()?["status"] == "generating" {
            settings::set(&json!({ "comfyLan": !on }))?;
            return fail("ComfyUI is generating. Change this when it’s done.");
        }
        crate::comfy_pc::stop();
        for _ in 0..40 {
            if version().await.is_err() {
                break;
            }
            sleep(250).await;
        }
        ping().await?;
    }
    Ok(sharing())
}
