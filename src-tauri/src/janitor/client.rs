//! File d'attente unique : une requête à la fois, une par seconde au plus, sans nouvelle tentative.
//! Les requêtes partent de la page Janitor elle-même, avec ma session.
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;
use tokio::sync::{Notify, oneshot};

use super::traffic::{self, Own, mark_own};
use super::{auth, cookies, window};
use crate::core::emit;
use crate::error::{AppError, Res, fail};
use crate::net;
use crate::util::{Js, is_janitor_url, is_match, new_id, sleep};

const GAP: Duration = Duration::from_millis(1050);
pub fn gap() -> Duration {
    // Les essais contre le faux Janitor peuvent aller plus vite ; l'app livrée, jamais.
    #[cfg(feature = "e2e")]
    if let Some(ms) = std::env::var("JCS_E2E_GAP").ok().and_then(|v| v.parse().ok()) {
        return Duration::from_millis(ms);
    }
    GAP
}

struct Item {
    id: String,
    label: String,
    method: String,
    first: bool,
    /// Présent tant que la tâche attend son tour.
    turn: Option<oneshot::Sender<Res<()>>>,
}
#[derive(Default)]
struct Queue {
    items: Vec<Item>,
    /// Une tâche tourne, ou la suivante attend la fin de l'écart d'une seconde.
    busy: bool,
    last: Option<Instant>,
    blocked: Option<String>,
}
/// L'app a montré la page Janitor elle-même, pour une vérification.
static SHOWN_FOR_CHECK: AtomicBool = AtomicBool::new(false);
static QUEUE: LazyLock<Mutex<Queue>> = LazyLock::new(Mutex::default);

pub fn items() -> Value {
    json!(QUEUE.lock().items.iter().map(|i| json!({ "id": i.id, "label": i.label, "method": i.method, "state": if i.turn.is_some() { "waiting" } else { "running" } })).collect::<Vec<_>>())
}
pub fn blocked_reason() -> Option<String> {
    QUEUE.lock().blocked.clone()
}
fn publish() {
    emit("queue", items());
}
fn flush(error: &AppError) {
    let waiting: Vec<Item> = {
        let mut queue = QUEUE.lock();
        let (waiting, running) = std::mem::take(&mut queue.items).into_iter().partition(|i| i.turn.is_some());
        queue.items = running;
        waiting
    };
    for turn in waiting.into_iter().filter_map(|i| i.turn) {
        let _ = turn.send(Err(error.clone()));
    }
    publish();
}
pub fn cancel() {
    flush(&AppError::new("Queue cancelled.", "CANCELLED"));
}
/// Vérification humaine demandée : tout s'arrête et la fenêtre Janitor s'affiche.
pub fn block(reason: impl Into<String>) -> AppError {
    let error = AppError::new(reason, "BLOCKED");
    let first = QUEUE.lock().blocked.replace(error.message.clone()).is_none();
    flush(&error);
    if first {
        SHOWN_FOR_CHECK.store(!window::is_visible(), Ordering::Relaxed);
        tauri::async_runtime::spawn(window::show());
    }
    auth::publish();
    error
}
pub fn unblock() {
    let was = QUEUE.lock().blocked.take().is_some();
    if was {
        // La page ne s'était ouverte que pour cette vérification : elle se range une fois passée.
        if SHOWN_FOR_CHECK.swap(false, Ordering::Relaxed) && let Some(win) = window::existing() {
            window::hide(&win);
        }
        auth::publish();
    }
}

/// Donne le tour suivant, au plus tôt une seconde après le dernier.
fn pump() {
    let wait = {
        let mut queue = QUEUE.lock();
        if queue.busy || queue.items.iter().all(|i| i.turn.is_none()) {
            return;
        }
        queue.busy = true;
        queue.last.map_or(Duration::ZERO, |at| gap().saturating_sub(at.elapsed()))
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(wait).await;
        let turn = {
            let mut queue = QUEUE.lock();
            // Une action demandée par un clic passe devant les lectures d'arrière-plan, au même rythme.
            let next = queue.items.iter().position(|i| i.first && i.turn.is_some()).or_else(|| queue.items.iter().position(|i| i.turn.is_some()));
            match next {
                Some(at) => {
                    queue.last = Some(Instant::now());
                    queue.items[at].turn.take()
                }
                None => {
                    queue.busy = false;
                    None
                }
            }
        };
        if let Some(turn) = turn {
            publish();
            // Si l'appel a été abandonné, son garde (Turn) a déjà été ou sera libéré par lui.
            let _ = turn.send(Ok(()));
        }
    });
}
/// Libère la place quoi qu'il arrive à la tâche.
struct Turn(String);
impl Drop for Turn {
    fn drop(&mut self) {
        {
            let mut queue = QUEUE.lock();
            let Some(at) = queue.items.iter().position(|i| i.id == self.0) else { return };
            let item = queue.items.remove(at);
            if item.turn.is_none() {
                queue.busy = false;
            }
        }
        publish();
        pump();
    }
}
pub async fn enqueue<T>(label: &str, method: &str, first: bool, task: impl Future<Output = Res<T>>) -> Res<T> {
    let (send, receive) = oneshot::channel();
    let id = new_id();
    {
        let mut queue = QUEUE.lock();
        if let Some(reason) = &queue.blocked {
            return Err(AppError::new(format!("{reason} Sort it out in the Janitor window, then click Resume."), "BLOCKED"));
        }
        queue.items.push(Item { id: id.clone(), label: label.to_owned(), method: method.to_owned(), first, turn: Some(send) });
    }
    let _turn = Turn(id);
    publish();
    pump();
    receive.await.unwrap_or_else(|_| Err(AppError::new("Queue cancelled.", "CANCELLED")))?;
    task.await
}

// ───────────── Requêtes ─────────────
#[derive(Clone, Default)]
pub struct Request {
    pub label: String,
    pub method: &'static str,
    pub url: String,
    pub body: Option<String>,
    pub first: bool,
}
impl Request {
    pub fn get(label: impl Into<String>, url: impl Into<String>) -> Self {
        Self { label: label.into(), method: "GET", url: url.into(), body: None, first: false }
    }
}
pub struct Answer {
    pub status: i64,
    pub text: String,
    /// None : la réponse n'est pas du JSON.
    pub json: Option<Value>,
}

pub async fn request(req: Request) -> Res<Answer> {
    if !is_janitor_url(&req.url) {
        return fail("Request refused: the address isn’t on janitorai.com.");
    }
    enqueue(&req.label, req.method, req.first, send_now(&req)).await
}
/// La page Janitor, avec un jeton encore valable. Sans session, la requête part tout de suite : beaucoup de lectures sont publiques.
async fn ready_page() -> Res<window::Page> {
    let win = window::ensure_page().await?;
    if !traffic::has_fresh_auth() {
        find_token(&win).await?;
    }
    match blocked_reason() {
        Some(reason) => Err(AppError::new(reason, "BLOCKED")),
        None => Ok(win),
    }
}
/// La page ouverte date d'avant ma connexion : elle ne connaît pas encore mon jeton.
static OUTDATED: AtomicBool = AtomicBool::new(false);
pub fn page_is_outdated() {
    OUTDATED.store(true, Ordering::Relaxed);
}
/// Laisse à la page le temps de renouveler son jeton. Une seule attente par page ouverte : un jeton introuvable ne ralentit pas la suite.
async fn find_token(win: &window::Page) -> Res<()> {
    static WAITED: AtomicU64 = AtomicU64::new(u64::MAX);
    // Un jeton expiré : la page est ouverte depuis longtemps, elle le renouvelle en se rechargeant.
    let mut reload = traffic::has_auth();
    traffic::clear_auth();
    let mut calm = 0;
    for _ in 0..120 {
        let session = auth::token_from_page(win).await;
        // Restée sur la page de connexion, elle ne montrerait jamais mon jeton : retour à l'accueil, une fois.
        if session && !traffic::has_auth() && !window::is_visible() && OUTDATED.swap(false, Ordering::Relaxed) {
            window::go_home(win).await?;
            reload = false;
            continue;
        }
        if !session || traffic::has_auth() || (!reload && WAITED.load(Ordering::Relaxed) == window::load_number()) {
            break;
        }
        if reload && window::is_loaded() && !window::is_visible() {
            window::reload(win);
            sleep(250).await;
            window::ensure_page().await?;
        }
        reload = false;
        if window::is_loaded() {
            calm += 1;
        }
        if calm > 12 {
            WAITED.store(window::load_number(), Ordering::Relaxed);
            break;
        }
        sleep(250).await;
    }
    Ok(())
}
/// Envoie tout de suite, depuis la page Janitor. Réservé à une tâche déjà dans la file.
pub async fn send_now(req: &Request) -> Res<Answer> {
    if !is_janitor_url(&req.url) {
        return fail("Request refused: the address isn’t on janitorai.com.");
    }
    let mut result = fetch_from_page(req).await?;
    // Refusée avant même d'être lue : l'envoyer de nouveau, une fois les cookies allégés, ne la fait pas deux fois.
    for tries in 0.. {
        if result["status"] != TOO_HEAVY {
            break;
        }
        lighten(tries).await?;
        tokio::time::sleep(gap()).await;
        result = fetch_from_page(req).await?;
    }
    interpret(&req.label, &result)
}
const TOO_HEAVY: i64 = 431;
/// Trois allégements au plus : d'abord les doubles, puis le superflu, puis ce que le site aurait reposé entre-temps.
async fn lighten(tries: u32) -> Res<()> {
    let win = window::ensure_page().await?;
    if tries > 2 || !cookies::lighten(&win).await {
        return Err(AppError::new("Janitor refuses your session: its cookies are too big, even after a clean-up. Log out from the account menu, then sign in again.", "SESSION"));
    }
    window::reopen_if_refused(&win).await
}
async fn fetch_from_page(req: &Request) -> Res<Value> {
    let win = ready_page().await?;
    let _own = mark_own(req.method, &req.url);
    window::run(&win, "
        const headers = { accept: 'application/json', ...a.headers }
        if (a.body) headers['content-type'] = 'application/json'
        try {
            const res = await fetch(a.url, { method: a.method, headers, body: a.body ?? undefined, credentials: 'include', signal: AbortSignal.timeout(45000) })
            return { status: res.status, text: await res.text(), mitigated: res.headers.get('cf-mitigated') === 'challenge', error: null }
        } catch (error) {
            return { status: 0, text: '', mitigated: false, error: String(error) }
        }", &json!({ "url": req.url, "method": req.method, "body": req.body, "headers": traffic::auth_headers() })).await
}
const LIMITED: &str = "Janitor is limiting requests (429). Wait a few minutes before resuming.";
const CHECK: &str = "Janitor is asking for a check (403).";
fn is_challenge(text: &str) -> bool {
    is_match(crate::re!("(?i)cf-challenge|challenge-platform|Just a moment"), text)
}
fn expired() -> AppError {
    auth::mark_expired();
    AppError::new("Your Janitor session expired. Sign in again in the window that opens.", "EXPIRED")
}
fn interpret(label: &str, r: &Value) -> Res<Answer> {
    if let Some(error) = r["error"].as_str() {
        let late = error.to_lowercase().contains("timeout") || error.to_lowercase().contains("timed out");
        return Err(AppError::new(if late { format!("“{label}”: Janitor didn’t answer within 45 s.") } else { format!("“{label}”: the request didn’t go out. Check your connection and the endpoint address.") }, "NETWORK"));
    }
    let status = r["status"].as_i64().unwrap_or(0);
    let text = r["text"].text();
    if status == 429 {
        return Err(block(LIMITED));
    }
    if status == 403 || r["mitigated"].is_true() || (text.trim_start().starts_with('<') && is_challenge(&text)) {
        return Err(block(CHECK));
    }
    if status == 401 {
        return Err(expired());
    }
    let json = if text.is_empty() { Some(Value::Null) } else { serde_json::from_str::<Value>(&text).ok() };
    if !(200..300).contains(&status) {
        let detail = json.as_ref().and_then(|j| j["message"].opt_text()).map_or_else(String::new, |m| format!(" {m}"));
        return Err(AppError::new(format!("“{label}” failed: Janitor answered {status}.{detail}"), "HTTP"));
    }
    Ok(Answer { status, text, json })
}

/// Télécharge une image publique du site, dans la même file. Sans cookie ni jeton : elle n'en demande pas.
pub async fn download_image(url: &str, label: &str) -> Res<Vec<u8>> {
    if !is_janitor_url(url) {
        return fail("Image outside janitorai.com.");
    }
    enqueue(label, "GET", false, async {
        let res = net::IMAGES.get(url).timeout(Duration::from_secs(30)).send().await.map_err(|_| AppError::new("The image can’t be reached. Check your connection.", "NETWORK"))?;
        let status = res.status().as_u16();
        if status == 403 || status == 429 {
            return Err(block(format!("Janitor refused an image ({status}).")));
        }
        let is_image = res.headers().get("content-type").and_then(|t| t.to_str().ok()).is_some_and(|t| t.starts_with("image/"));
        if !res.status().is_success() || !is_image {
            return fail(format!("Image unavailable ({status})."));
        }
        Ok(res.bytes().await.map_err(|_| AppError::new("The image can’t be reached. Check your connection.", "NETWORK"))?.to_vec())
    }).await
}
/// Dépose un fichier à l'adresse signée que Janitor vient de donner. Aucun cookie ni jeton ne part avec.
pub async fn put_signed(url: &str, bytes: Vec<u8>, mime: &str, label: &str) -> Res<()> {
    let ok = Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.username().is_empty() && u.domain().is_some_and(|d| d.contains('.') && d.rsplit('.').next().is_some_and(|t| t.len() > 1 && t.chars().all(|c| c.is_ascii_alphabetic()))));
    if !ok {
        return fail("Upload address refused.");
    }
    enqueue(label, "PUT", false, async {
        // L'adresse signée est un secret temporaire : elle ne va pas dans le message.
        let status = net::STRICT.put(url).header("content-type", mime).body(bytes).timeout(Duration::from_secs(120)).send().await.map_or(0, |r| r.status().as_u16());
        match status {
            200..300 => Ok(()),
            0 => Err(AppError::new(format!("“{label}” failed: the storage can’t be reached."), "HTTP")),
            _ => Err(AppError::new(format!("“{label}” failed: the storage answered {status}."), "HTTP")),
        }
    }).await
}

// ───────────── Réponse au fil de l'eau ─────────────
/// Bouton Stop : partagé entre l'interface et la réponse en cours.
#[derive(Clone, Default)]
pub struct Stop(Arc<(AtomicBool, Notify)>);
impl Stop {
    pub fn stop(&self) {
        self.0.0.store(true, Ordering::SeqCst);
        self.0.1.notify_waiters();
    }
    pub fn is_set(&self) -> bool {
        self.0.0.load(Ordering::SeqCst)
    }
    pub async fn wait(&self) {
        loop {
            let told = self.0.1.notified();
            if self.is_set() {
                return;
            }
            // Relu régulièrement : un arrêt entre le test et l'attente ne se perd pas.
            tokio::select! { () = told => {}, () = sleep(200) => {} }
        }
    }
    pub fn error() -> AppError {
        AppError::new("Stopped.", "CANCELLED")
    }
}

pub struct Stream {
    pub status: i64,
    pub headers: HashMap<String, String>,
    early: Vec<String>,
    done: bool,
    heard: Instant,
    link: Link,
    stop: Stop,
}
/// Ce qui relie l'app à la réponse en cours dans la page. À sa disparition, la page l'oublie aussi.
struct Link {
    id: String,
    win: window::Page,
    _own: Own,
}
impl Link {
    async fn poll(&self) -> Option<Value> {
        window::run(&self.win, "const s = window.__jcsStreams?.[a]; return s ? { status: s.status, headers: s.headers, done: s.done, error: s.error, chunks: s.chunks.splice(0) } : null", &json!(self.id)).await.ok().filter(|v| !v.is_null())
    }
}
impl Drop for Link {
    fn drop(&mut self) {
        let (win, id) = (self.win.clone(), json!(self.id));
        tauri::async_runtime::spawn(async move { window::run(&win, "const all = window.__jcsStreams; all?.[a]?.stop.abort(); if (all) delete all[a]", &id).await });
    }
}
/// Ouvre un POST dont la réponse arrive par morceaux, depuis la page comme les autres requêtes.
/// Seul le départ prend une place dans la file : une longue réponse ne bloque pas le reste.
pub async fn open_stream(label: &str, url: &str, body: &Value, extra: Value, stop: &Stop) -> Res<Stream> {
    let mut tries = 0;
    loop {
        let stream = start_stream(label, url, body, extra.clone(), stop).await?;
        if stream.status != TOO_HEAVY {
            return Ok(stream);
        }
        drop(stream);
        lighten(tries).await?;
        tries += 1;
    }
}
async fn start_stream(label: &str, url: &str, body: &Value, extra: Value, stop: &Stop) -> Res<Stream> {
    let id = new_id();
    let link = enqueue(label, "POST", true, async {
        let win = ready_page().await?;
        if stop.is_set() {
            return Err(Stop::error());
        }
        let link = Link { id: id.clone(), win, _own: mark_own("POST", url) };
        let headers = crate::util::merge(traffic::auth_headers(), extra);
        window::run(&link.win, "
            const all = (window.__jcsStreams ??= {})
            const s = { status: 0, headers: {}, chunks: [], done: false, error: null, stop: new AbortController() }
            all[a.id] = s
            void (async () => {
                try {
                    const res = await fetch(a.url, { method: 'POST', headers: { ...a.headers, accept: 'text/event-stream', 'content-type': 'application/json' }, body: a.body, credentials: 'include', signal: s.stop.signal })
                    res.headers.forEach((value, key) => { s.headers[key] = value })
                    const reader = res.body?.getReader()
                    const decoder = new TextDecoder()
                    s.status = res.status
                    for (;;) {
                        const part = await reader?.read()
                        if (!part || part.done) break
                        s.chunks.push(decoder.decode(part.value, { stream: true }))
                    }
                } catch (error) {
                    s.error = String(error)
                }
                s.done = true
            })()", &json!({ "id": link.id, "url": url, "body": body.to_string(), "headers": headers })).await?;
        Ok(link)
    }).await?;
    let mut stream = Stream { status: 0, headers: HashMap::new(), early: Vec::new(), done: false, heard: Instant::now(), link, stop: stop.clone() };
    while stream.status == 0 {
        let Some(chunks) = stream.step().await? else { return Err(AppError::new("Janitor closed the connection without an answer. Try again.", "NETWORK")) };
        stream.early.extend(chunks);
    }
    Ok(stream)
}
impl Stream {
    /// Un relevé de la page. None quand tout est lu.
    async fn step(&mut self) -> Res<Option<Vec<String>>> {
        if self.done {
            return Ok(None);
        }
        let state = tokio::select! {
            () = self.stop.wait() => return Err(Stop::error()),
            state = self.link.poll() => state,
        };
        let state = state.ok_or_else(|| AppError::new("The Janitor page changed while the reply was coming in. Try again.", "NETWORK"))?;
        if state["error"].is_string() {
            return Err(AppError::new("The connection to Janitor was cut while the reply was coming in. Try again.", "NETWORK"));
        }
        if self.status == 0 {
            self.status = state["status"].as_i64().unwrap_or(0);
            self.headers = state["headers"].object().into_iter().map(|(k, v)| (k.to_lowercase(), v.text())).collect();
        }
        let chunks: Vec<String> = state["chunks"].items().iter().map(Js::text).collect();
        self.done = state["done"].is_true();
        if !chunks.is_empty() {
            self.heard = Instant::now();
        } else if !self.done {
            if self.heard.elapsed() > Duration::from_secs(180) {
                return Err(AppError::new("No answer for 3 minutes. Try again, or pick another model.", "NETWORK"));
            }
            sleep(80).await;
        }
        Ok(Some(chunks))
    }
    pub async fn next(&mut self) -> Res<Option<String>> {
        if !self.early.is_empty() {
            return Ok(Some(self.early.drain(..).collect()));
        }
        Ok(self.step().await?.map(|c| c.concat()))
    }
    pub async fn whole(&mut self) -> Res<String> {
        let mut text = String::new();
        while let Some(part) = self.next().await? {
            text += &part;
        }
        Ok(text)
    }
    /// Même règle que pour les autres requêtes : une vérification humaine ou une limite arrête tout.
    pub fn check(&self, text: &str) -> Res<()> {
        let json = self.headers.get("content-type").is_some_and(|t| t.contains("json"));
        if self.headers.get("cf-mitigated").is_some_and(|m| m == "challenge") || (!json && (self.status == 403 || is_challenge(text))) {
            return Err(block(CHECK));
        }
        if self.status == 429 && !json {
            return Err(block(LIMITED));
        }
        if self.status == 401 {
            return Err(expired());
        }
        Ok(())
    }
}
