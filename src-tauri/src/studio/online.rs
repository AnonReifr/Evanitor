//! La file des sites en ligne (PixAI, Tensor.Art), par leur API officielle et avec ma clé. Chaque site a la sienne ; ses règles sont dans son fichier.
//! Chaque image coûte des crédits. Une demande dont on ignore si elle est arrivée ne repart donc jamais seule : c'est à moi de cliquer Retry.
//! Les images payées sont suivies jusqu'au bout, même après une panne de réseau ou une fermeture de l'app.
use std::collections::HashSet;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::sync::Notify;
use tokio::time::timeout;

use super::{pixai, queue, signin, tensor};
use crate::args;
use crate::db;
use crate::error::{AppError, Res, app as fault, fail};
use crate::net;
use crate::re;
use crate::secrets;
use crate::util::{Js, is_match, merge, new_id, now_ms};

/// Pas plus d'une question toutes les 2 s à un site, toutes images confondues.
const PACE: u64 = if cfg!(feature = "e2e") { 150 } else { 2000 };
/// Une image inconnue juste après sa création est normale.
const YOUNG: i64 = if cfg!(feature = "e2e") { 1500 } else { 90_000 };
/// Avant de reproposer une image que le site ne peut pas encore prendre.
const FULL: i64 = if cfg!(feature = "e2e") { 600 } else { 15_000 };
/// Une vidéo pèse bien plus qu'une image.
const BIGGEST: u64 = 300 * 1024 * 1024;

struct Live {
    running: HashSet<String>,
    /// Ce que l'app attend, dit sous mes images.
    note: String,
    /// Le site a refusé la clé : plus rien ne part avant la suivante.
    refused: bool,
    /// Le site est plein : rien avant cette heure.
    hold: i64,
}
struct Spot {
    wake: Notify,
    live: Mutex<Option<Live>>,
}
#[derive(Clone, Copy, PartialEq)]
pub enum Site { Pixai, Tensor }
pub const SITES: [Site; 2] = [Site::Pixai, Site::Tensor];

/// Ce que devient une demande.
pub enum Sent {
    /// Son numéro, et ce que coûte chaque image quand le site l'a dit avant.
    Made(String, Option<f64>),
    /// Rien n'a été envoyé : elle coûte plus que ce que j'ai vu, ou je n'ai rien vu. À moi de l'accepter.
    Asks(f64),
    BadKey,
    /// Rien n'a été créé : elle attend son tour ici.
    Full(String),
    /// Rien n'a été créé, et rien ne le sera.
    Refused(String),
    /// Sans réponse claire : elle a peut-être été payée.
    Unsure,
}
/// Où en est une image payée.
pub enum Now {
    Waiting,
    Running,
    Done { urls: Vec<Option<String>>, seed: Option<i64>, credits: Option<f64>, seconds: Option<f64> },
    Failed(String),
    Missing,
    BadKey,
    Silent,
}
pub enum Lost {
    /// Rien n'est parti.
    Before,
    /// Parti, sans réponse : le site l'a peut-être reçu.
    After,
}

impl Site {
    /// Se choisit comme un workflow : c'est aussi son nom dans la base.
    pub fn id(self) -> &'static str {
        match self { Self::Pixai => "pixai", Self::Tensor => "tensor" }
    }
    pub fn name(self) -> &'static str {
        match self { Self::Pixai => "PixAI", Self::Tensor => "Tensor.Art" }
    }
    pub fn secret(self) -> &'static str {
        match self { Self::Pixai => pixai::KEY, Self::Tensor => tensor::KEY }
    }
    pub fn of(id: &str) -> Option<Self> {
        // « tensor-image » est un autre mode du même site.
        SITES.into_iter().find(|s| id.strip_prefix(s.id()).is_some_and(|rest| rest.is_empty() || rest.starts_with('-')))
    }
    /// Ses modes de Create : workflow, nom et mode.
    pub fn flows(self) -> &'static [(&'static str, &'static str, &'static str)] {
        match self { Self::Pixai => &[("pixai", "PixAI", "text")], Self::Tensor => &tensor::FLOWS }
    }
    pub fn known(id: &str) -> Res<Self> {
        Self::of(id).ok_or_else(|| fault("Unknown engine."))
    }
    fn spot(self) -> &'static Spot {
        static SPOTS: [Spot; 2] = [const { Spot { wake: Notify::const_new(), live: Mutex::new(None) } }; 2];
        &SPOTS[self as usize]
    }
    fn live<T>(self, act: impl FnOnce(&mut Live) -> T) -> T {
        act(self.spot().live.lock().get_or_insert_with(|| Live { running: HashSet::new(), note: String::new(), refused: false, hold: 0 }))
    }
    fn mine(self) -> String {
        format!("engine = '{}'", self.id())
    }
    fn unsure(self) -> String {
        format!("The connection dropped while sending, so {0} may have made and charged this one. Check your credits on {0} before you retry.", self.name())
    }
    pub async fn catalog(self, flow: &str) -> Res<Value> {
        match self { Self::Pixai if self.by_page() => Ok(pixai::page_catalog()), Self::Pixai => Ok(pixai::catalog()), Self::Tensor => tensor::catalog(flow).await }
    }
    /// base : ce avec quoi une LoRA doit aller, la famille chez PixAI, le modèle chez Tensor.Art.
    pub async fn search(self, what: &str, words: &str, base: &str, offset: i64) -> Res<Value> {
        match self { Self::Pixai => pixai::search(what, words, base, offset).await, Self::Tensor => tensor::search(what, words, base).await }
    }
    /// Vérifie la clé collée sans rien générer, puis la garde.
    pub async fn take_key(self, pasted: &str) -> Res<()> {
        let key = match self { Self::Pixai => pixai::check_key(pasted).await?, Self::Tensor => tensor::check_key(pasted).await? };
        secrets::set(self.secret(), &key).await?;
        if self == Self::Tensor {
            secrets::forget(&tensor::OLD).await;
        }
        self.new_key();
        Ok(())
    }
    pub async fn drop_key(self) -> Res<()> {
        secrets::set(self.secret(), "").await?;
        self.new_key();
        Ok(())
    }
    /// Ce qui attendait reprend.
    fn new_key(self) {
        self.live(|l| {
            l.refused = false;
            l.note.clear();
        });
        queue::tell();
        self.wake();
    }
    pub fn wake(self) {
        self.spot().wake.notify_one();
    }
    /// none : pas de clé ; refused : elle ne marche plus.
    fn key_state(self) -> &'static str {
        if !secrets::has(self.secret()) { "none" } else if self.live(|l| l.refused) { "refused" } else { "ok" }
    }
    /// PixAI sans clé : mes images se font sur sa page (signin.rs). Une clé refusée n'y mène jamais toute seule.
    pub fn by_page(self) -> bool {
        signin::HERE && self == Self::Pixai && !secrets::has(self.secret())
    }
    pub fn ready(self) -> Res<()> {
        let name = self.name();
        match self.key_state() {
            "ok" => Ok(()),
            "none" => Err(AppError::new(if self == Self::Tensor { "Sign in to Tensor.Art first.".into() } else { format!("Add your {name} key first.") }, "ONLINE_KEY")),
            _ => Err(AppError::new(format!("{name} refused your key. {}", self.again()), "ONLINE_KEY")),
        }
    }
    fn again(self) -> &'static str {
        match self { Self::Pixai => "Paste a new one.", Self::Tensor => "Sign in again." }
    }
    /// Combien de demandes à la fois chez le site. L'offre gratuite de Tensor.Art en prend deux sans refuser ; PixAI dit lui-même quand il est plein.
    fn most(self) -> usize {
        match self { Self::Pixai => usize::MAX, Self::Tensor => 2 }
    }
    /// Pour l'interface : cette image est en cours de dessin.
    pub fn is_running(self, task: &str) -> bool {
        self.live(|l| l.running.contains(task))
    }
    /// Combien d'images par demande.
    fn batches(self, count: i64) -> Vec<i64> {
        match self { Self::Pixai => pixai::batches(count), Self::Tensor => vec![1; usize::try_from(count).unwrap_or(1)] }
    }
}
/// Pour l'interface : la clé et l'attente de chaque site.
pub fn state() -> Value {
    Value::Object(SITES.into_iter().map(|s| {
        let key = s.key_state();
        let note = if key == "refused" { format!("{} refused your key. {} to go on.", s.name(), s.again().trim_end_matches('.')) } else { s.live(|l| l.note.clone()) };
        (s.id().to_owned(), json!({ "key": key, "note": note, "account": s == Site::Pixai && secrets::has(signin::SESSION) }))
    }).collect())
}

// ───────────── Demander ─────────────
/// Une question à une API, avec ma clé : jamais de redirection.
pub async fn ask(url: String, key: Option<&str>, body: Option<&Value>) -> Result<(u16, Value), Lost> {
    let mut request = match body {
        Some(body) => net::STRICT.post(url).header("content-type", "application/json").body(body.to_string()),
        None => net::STRICT.get(url),
    };
    if let Some(key) = key {
        request = request.bearer_auth(key);
    }
    answer_of(request).await
}
/// Envoie, et dit si une demande sans réponse a pu partir.
pub async fn answer_of(request: reqwest::RequestBuilder) -> Result<(u16, Value), Lost> {
    let answer = request.timeout(Duration::from_secs(60)).send().await.map_err(|e| if e.is_connect() { Lost::Before } else { Lost::After })?;
    let status = answer.status().as_u16();
    let text = answer.text().await.map_err(|_| Lost::After)?;
    Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
}
/// Une image ou une vidéo publique. Ma clé ne part jamais avec : l'adresse est celle d'un autre serveur.
pub async fn download(url: &str) -> Res<Vec<u8>> {
    let lost = || fault("This image can’t be downloaded yet.");
    if !url.starts_with("https://") && !cfg!(feature = "e2e") {
        return Err(lost());
    }
    let answer = net::IMAGES.get(url).timeout(Duration::from_secs(300)).send().await.map_err(|_| lost())?;
    if !answer.status().is_success() || answer.content_length().is_some_and(|n| n > BIGGEST) {
        return Err(lost());
    }
    let bytes = answer.bytes().await.map_err(|_| lost())?.to_vec();
    if kind_of(&bytes).is_some() { Ok(bytes) } else { Err(lost()) }
}
/// L'extension d'un fichier reçu, d'après son contenu.
fn kind_of(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [_, _, _, _, b'f', b't', b'y', b'p', ..] => Some("mp4"),
        [0x1a, 0x45, 0xdf, 0xa3, ..] => Some("webm"),
        _ => match crate::picture::sniff(bytes) { "image/jpeg" => Some("jpg"), "image/webp" => Some("webp"), "image/png" => Some("png"), "image/gif" => Some("gif"), _ => None },
    }
}
/// Mes tags, puis mon prompt.
pub fn words_of(own: &Value) -> String {
    [own["tags"].str(), own["prompt"].str()].iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(",\n")
}
/// Le format le plus proche d'une taille : en ligne, aucune n'est libre.
pub fn nearest<'a>(own: &Value, formats: impl Iterator<Item = (&'a str, [i64; 2])>) -> &'a str {
    let formats: Vec<_> = formats.collect();
    if let Some(f) = formats.iter().find(|f| own["format"] == f.0) {
        return f.0;
    }
    let wanted = own["width"].num().zip(own["height"].num()).filter(|(w, h)| *w > 0.0 && *h > 0.0).map_or(0.75, |(w, h)| w / h);
    // Un portrait reste vertical, même si le carré est un peu plus proche.
    let far = |f: &(&str, [i64; 2])| {
        let shape = (f.1[0] as f64 / f.1[1] as f64).ln();
        (shape - wanted.ln()).abs() + if shape.signum() == wanted.ln().signum() && shape != 0.0 || wanted == 1.0 { 0.0 } else { 0.2 }
    };
    formats.iter().min_by(|a, b| far(a).total_cmp(&far(b))).map_or("1:1", |f| f.0)
}

// ───────────── Envoyer ─────────────
fn failed(site: Site, test: &str, args: &[Value], why: &str) -> Res<()> {
    let mut all = vec![json!(why)];
    all.extend_from_slice(args);
    db::run(&format!("UPDATE studio_jobs SET status = 'failed', error = ?, detail = '' WHERE {} AND {test}", site.mine()), &all)?;
    Ok(())
}
/// Met une génération dans la file.
pub async fn add(site: Site, settings: &Value, count: i64, target: &Value) -> Res<String> {
    if site.by_page() {
        return signin::ask(settings, count, target);
    }
    site.ready()?;
    let (kept, seeded) = match site { Site::Pixai => (without(pixai_settings(settings)?, &["steps", "cfg"]), true), Site::Tensor => tensor::prepare(settings).await? };
    let (group, fixed) = (new_id(), settings["seed"].as_i64().filter(|s| *s >= 0));
    db::transaction(|| {
        let mut position = 0;
        for size in site.batches(count.clamp(1, 12)) {
            let batch = new_id();
            // Tensor.Art ne dit pas la seed qu'il tire : l'app la choisit, pour pouvoir refaire l'image.
            let seed = match site { Site::Tensor => seeded.then(|| fixed.map_or_else(tensor::random_seed, |s| tensor::seed_near(s + position))), Site::Pixai => fixed.map(|s| s + position) };
            let own = merge(kept.clone(), json!({ "flow": settings["flow"], "seed": seed }));
            for _ in 0..size {
                db::run("INSERT INTO studio_jobs (id, group_id, position, settings, target, created, engine, batch) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", args![new_id(), group, position, own.to_string(), if target.is_object() { json!(target.to_string()) } else { Value::Null }, now_ms(), site.id(), batch])?;
                position += 1;
            }
        }
        Ok(())
    })?;
    queue::tell();
    site.wake();
    Ok(group)
}
/// Les réglages de PixAI, vérifiés, sans ce que PixAI ne règle pas.
pub fn pixai_settings(settings: &Value) -> Res<Value> {
    let number = |v: &Value| is_match(re!(r"^\d{1,24}$"), v.str());
    if settings["prompt"].str().trim().is_empty() {
        return fail("Write a prompt.");
    }
    if !number(&settings["model"]) {
        return fail("Choose a PixAI model.");
    }
    if settings["loras"].items().iter().any(|l| l["on"] != false && !number(&l["name"])) {
        return fail("One of these LoRAs isn’t from PixAI. Remove it.");
    }
    Ok(without(settings.clone(), &["sampler", "scheduler", "image", "denoise"]))
}
fn without(mut settings: Value, keys: &[&str]) -> Value {
    for key in keys {
        settings.as_object_mut().map(|o| o.shift_remove(*key));
    }
    settings
}
/// Envoie une demande. Vrai s'il en reste à envoyer tout de suite.
async fn send_one(site: Site, key: &str) -> Res<bool> {
    if site.live(|l| l.hold) > now_ms() {
        return Ok(false);
    }
    // Les suivantes attendent ici, où elles s'annulent encore.
    if queue::jobs(&format!("{} AND status = 'sent'", site.mine()), &[])?.len() >= site.most() {
        return Ok(false);
    }
    let new = queue::jobs(&format!("{} AND status = 'new'", site.mine()), &[])?;
    let Some(first) = new.first() else { return Ok(false) };
    let whole: Vec<&Value> = new.iter().filter(|j| j["batch"] == first["batch"]).collect();
    // Une série de quatre dont une partie est déjà là repart image par image.
    let part = if whole.len() == 4 { whole } else { vec![first] };
    let batch = new_id();
    // Noté avant l'envoi : une coupure ici ne fera jamais payer deux fois.
    db::transaction(|| {
        for job in &part {
            db::run("UPDATE studio_jobs SET status = 'sending', batch = ? WHERE id = ? AND status = 'new'", args![batch, job["id"]])?;
        }
        Ok(())
    })?;
    let this = "batch = ? AND status = 'sending'";
    let (group, own) = (first["group_id"].text(), &first["settings"]);
    let again = || db::run(&format!("UPDATE studio_jobs SET status = 'new' WHERE {this}"), args![batch]);
    let sent = match site {
        Site::Pixai => pixai::send(key, own, part.len()).await,
        Site::Tensor => tensor::send(key, own).await,
    };
    match sent {
        Sent::Made(task, credits) => {
            if credits.is_some() {
                for job in &part {
                    db::run("UPDATE studio_jobs SET settings = ? WHERE id = ?", args![merge(job["settings"].clone(), json!({ "credits": credits })).to_string(), job["id"]])?;
                }
            }
            db::run(&format!("UPDATE studio_jobs SET status = 'sent', prompt_id = ?, sent_at = ? WHERE {this}"), args![task, now_ms(), batch])?;
            site.live(|l| l.note.clear());
        }
        Sent::Asks(credits) => {
            // Toute la série pose la même question, une seule fois.
            for job in new.iter().filter(|j| j["group_id"] == first["group_id"]) {
                db::run("UPDATE studio_jobs SET settings = ? WHERE id = ?", args![merge(job["settings"].clone(), json!({ "ask": credits })).to_string(), job["id"]])?;
            }
            failed(site, "group_id = ? AND status IN ('new', 'sending')", args![group], "Nothing was sent yet.")?;
        }
        Sent::BadKey => {
            again()?;
            site.live(|l| l.refused = true);
        }
        Sent::Full(note) => {
            again()?;
            site.live(|l| {
                l.hold = now_ms() + FULL;
                l.note = note;
            });
        }
        Sent::Refused(why) => failed(site, "group_id = ? AND status IN ('new', 'sending')", args![group], &why)?,
        Sent::Unsure => {
            failed(site, this, args![batch], &site.unsure())?;
            failed(site, "group_id = ? AND status = 'new'", args![group], "Not sent: the connection dropped just before.")?;
        }
    }
    queue::tell();
    Ok(site.live(|l| !l.refused && l.hold <= now_ms()))
}

// ───────────── Suivre ─────────────
/// Une question sur une image. Faux si le site ne répond pas.
async fn follow(site: Site, key: &str, task: &str) -> Res<bool> {
    let jobs = queue::jobs(&format!("{} AND status = 'sent' AND prompt_id = ?", site.mine()), args![task])?;
    let Some(first) = jobs.first() else { return Ok(true) };
    let now = match site { Site::Pixai => pixai::look(key, task).await, Site::Tensor => tensor::look(key, task, &first["settings"]).await };
    let this = "status = 'sent' AND prompt_id = ?";
    if matches!(now, Now::Done { .. } | Now::Failed(_)) {
        site.live(|l| l.running.remove(task));
    }
    match now {
        Now::Silent => return Ok(false),
        Now::Waiting => {}
        Now::Running => { site.live(|l| l.running.insert(task.to_owned())); }
        Now::BadKey => site.live(|l| l.refused = true),
        Now::Missing => if now_ms() - first["sent_at"].as_i64().unwrap_or(0) > YOUNG {
            failed(site, this, args![task], &format!("{} no longer has this image.", site.name()))?;
        },
        Now::Failed(why) => failed(site, this, args![task], &why)?,
        Now::Done { urls, seed, credits, seconds } => {
            let mut all = true;
            for job in &jobs {
                let at = usize::try_from(job["position"].as_i64().unwrap_or(0) - first["position"].as_i64().unwrap_or(0)).unwrap_or(0);
                let Some(url) = urls.get(at).cloned().flatten() else {
                    failed(site, "id = ?", args![job["id"]], &format!("{0} made this image but doesn’t give it. Look for it on {0}.", site.name()))?;
                    continue;
                };
                // Déjà payée : elle est redemandée jusqu'à ce qu'elle arrive.
                let Ok(bytes) = download(&url).await else { all = false; continue };
                let ext = kind_of(&bytes).unwrap_or("png");
                let mut own = job.clone();
                let seed = seed.map_or_else(|| own["settings"]["seed"].clone(), |s| json!(s));
                own["settings"] = merge(own["settings"].clone(), json!({ "seed": seed, "credits": credits.map_or_else(|| own["settings"]["credits"].clone(), |c| json!(c)) }));
                all &= queue::receive(&own, &json!({ "filename": format!("{}-{task}-{at}.{ext}", site.id()), "type": "online" }), bytes, seconds).await;
            }
            return Ok(all);
        }
    }
    Ok(true)
}
/// Retire ce qui n'est pas parti. Le reste est chez le site et ne s'arrête pas : l'image arrivera.
pub fn cancel(site: Site, group: &str) -> Res<i64> {
    db::run(&format!("DELETE FROM studio_jobs WHERE {} AND group_id = ? AND status = 'new'", site.mine()), args![group])?;
    queue::tidy()?;
    queue::tell();
    Ok(queue::jobs(&format!("{} AND group_id = ? AND status IN ('sending', 'sent')", site.mine()), args![group])?.len() as i64)
}

pub fn start() {
    // L'ancienne façon de Tensor.Art, sur sa page : ce qui y restait ne reviendra pas ici.
    let _ = db::run("UPDATE studio_jobs SET engine = 'tensor', status = 'failed', detail = '', error = CASE WHEN status = 'failed' THEN error ELSE 'This image stayed on Tensor.Art. Look for it there.' END WHERE engine = 'tensor-site'", &[]);
    for site in SITES {
        tauri::async_runtime::spawn(work(site));
    }
}
async fn work(site: Site) {
    let mine = site.mine();
    // L'app s'est fermée pendant un envoi : impossible de savoir s'il est arrivé.
    for lost in queue::jobs(&format!("{mine} AND status = 'sending'"), &[]).unwrap_or_default() {
        let _ = failed(site, "group_id = ? AND status = 'new'", args![lost["group_id"]], "Not sent: the app closed just before.");
    }
    let _ = failed(site, "status = 'sending'", &[], &site.unsure());
    let (mut turn, mut silent) = (0usize, 0u32);
    loop {
        let open = queue::jobs(&format!("{mine} AND status IN ('new', 'sent')"), &[]).unwrap_or_default();
        let key = if open.is_empty() || site.live(|l| l.refused) { None } else { secrets::get(site.secret()).await.ok().flatten() };
        let Some(key) = key else {
            site.spot().wake.notified().await;
            continue;
        };
        let more = send_one(site, &key).await.unwrap_or(false);
        let mut tasks: Vec<String> = queue::jobs(&format!("{mine} AND status = 'sent'"), &[]).unwrap_or_default().iter().map(|j| j["prompt_id"].text()).collect();
        tasks.dedup();
        // Les autres partent d'abord : elles attendent chez le site, pas ici.
        if more && queue::jobs(&format!("{mine} AND status = 'new'"), &[]).is_ok_and(|n| !n.is_empty()) {
            tokio::time::sleep(Duration::from_millis(250)).await;
            continue;
        }
        // Les plus anciennes sortent les premières : inutile de demander toutes les autres.
        tasks.truncate(3);
        let _ = timeout(Duration::from_millis(PACE * u64::from(1 + silent.min(6))), site.spot().wake.notified()).await;
        if tasks.is_empty() {
            continue;
        }
        turn = (turn + 1) % tasks.len();
        if matches!(follow(site, &key, &tasks[turn]).await, Ok(true)) {
            if silent > 0 {
                silent = 0;
                site.live(|l| l.note.clear());
            }
        } else {
            silent += 1;
            if silent > 2 {
                site.live(|l| l.note = format!("{} isn’t answering. Your images arrive as soon as it does.", site.name()));
            }
        }
        let _ = queue::tidy();
        queue::tell();
    }
}
