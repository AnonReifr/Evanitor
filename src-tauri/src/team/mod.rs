//! Un bot fait à plusieurs. L'hôte (le propriétaire) garde la version qui fait foi ; un ami qui a le code en a une copie.
//! Chacun écrit chez soi tout de suite, puis les deux versions se fusionnent (merge.rs). Seul le propriétaire publie.
//! doc.rs dit ce qui se partage, net.rs comment ça voyage.
use std::collections::{BTreeMap, HashSet};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use iroh::Watcher;
use iroh::endpoint::{Connection, RecvStream, SendStream};
use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::time::timeout;

use crate::args;
use crate::core::{changed, emit, notify};
use crate::db::{all, one, run};
use crate::error::{Res, app as fault, fail};
use crate::janitor::auth;
use crate::util::{Js, heavy, merge, now_iso, sleep};
use crate::{files, picture, secrets, store};

mod doc;
pub mod merge;
mod net;
pub use net::read_code;

use self::merge::merge3;

/// Changé quand deux versions de l'app ne se comprendraient plus.
const VERSION: i64 = 1;
const MOST_PEOPLE: usize = 8;

/// Ce qui part vers l'autre app.
enum Out {
    Message(Value),
    File(Value, Vec<u8>),
    /// Dernier message, puis la connexion se ferme.
    Bye(Value),
}
struct Peer {
    id: u32,
    who: Value,
    out: UnboundedSender<Out>,
    /// Ce qu'il a déjà reçu : seuls les champs changés repartent.
    seen: Value,
}
struct Team {
    owner: bool,
    owner_name: String,
    code: String,
    /// « connecting », « online », « offline », « ended ».
    status: &'static str,
    /// Numéro de la version montrée à l'interface, et dernière modification de l'interface qu'elle contient.
    rev: u64,
    ack: Value,
    doc: Value,
    /// Le champ où j'écris.
    field: Value,
    peers: Vec<Peer>,
    // Chez un ami :
    link: Option<UnboundedSender<Out>>,
    my_id: u32,
    people: Vec<Value>,
    known: Value,
    sent: Option<(u64, Value)>,
    images: Vec<Value>,
    asked: HashSet<String>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}
/// Toujours pris avant la base, jamais l'inverse : touched(), appelé depuis la base, passe par une file.
static TEAMS: LazyLock<Mutex<BTreeMap<String, Team>>> = LazyLock::new(Mutex::default);
static SHARED_IDS: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static TOUCHED: Mutex<Option<UnboundedSender<String>>> = Mutex::new(None);
static NUMBER: AtomicU32 = AtomicU32::new(1);

impl Team {
    fn new(owner: bool, owner_name: String, code: String, bot_id: &str) -> Res<Self> {
        Ok(Self {
            owner, owner_name, code, status: "connecting", rev: 1, ack: Value::Null, doc: doc::read(bot_id)?, field: Value::Null, peers: Vec::new(), link: None, my_id: 0, people: Vec::new(),
            known: json!({}), sent: None, images: Vec::new(), asked: HashSet::new(), task: None,
        })
    }
}

// ───────────── Qui est là ─────────────
/// Mon avatar Janitor, en tout petit : il voyage dans le message, personne n'a d'adresse à ouvrir.
fn my_avatar(src: &str) -> Value {
    static LAST: Mutex<Option<(String, Value)>> = Mutex::new(None);
    if let Some((_, made)) = LAST.lock().as_ref().filter(|(of, _)| of == src) {
        return made.clone();
    }
    let read = src.strip_prefix("jcs://cache/").and_then(|name| std::fs::read(files::cache_dir().join(name)).ok());
    let made = read.and_then(|bytes| picture::avatar(&bytes)).map_or(Value::Null, |small| json!(format!("data:image/webp;base64,{}", BASE64.encode(small))));
    if !made.is_null() {
        *LAST.lock() = Some((src.to_owned(), made.clone()));
    }
    made
}
fn me(field: &Value) -> Value {
    let auth = auth::state();
    json!({ "name": doc::clean_name(auth["username"].str()), "avatar": my_avatar(auth["avatarUrl"].str()), "field": field })
}
fn clean_person(p: &Value) -> Value {
    json!({ "name": doc::clean_name(p["name"].str()), "avatar": doc::clean_avatar(&p["avatar"]), "field": doc::clean_field(&p["field"]) })
}
fn everyone(team: &Team) -> Vec<Value> {
    let mine = merge(me(&team.field), json!({ "id": 0, "owner": true }));
    std::iter::once(mine).chain(team.peers.iter().map(|p| merge(p.who.clone(), json!({ "id": p.id, "owner": false })))).collect()
}
fn public(bot_id: &str, team: &Team) -> Value {
    let people: Vec<Value> = if team.owner { everyone(team) } else { team.people.clone() };
    let people: Vec<Value> = people.into_iter().map(|p| { let mine = p["id"] == team.my_id; merge(p, json!({ "me": mine })) }).collect();
    json!({ "botId": bot_id, "role": if team.owner { "owner" } else { "friend" }, "owner": team.owner_name, "status": team.status, "link": if team.owner { json!(crate::invite::link(&team.code)) } else { Value::Null }, "people": people })
}
pub fn list() -> Value {
    TEAMS.lock().iter().map(|(id, t)| public(id, t)).collect()
}
/// Une place à prendre à côté de moi, pour l'activité Discord.
#[cfg(desktop)]
pub struct Room { pub id: String, pub code: String, pub here: usize, pub most: usize }
/// Le bot partagé que j'ai sous les yeux ; sinon le premier que je partage. Seul le propriétaire invite.
#[cfg(desktop)]
pub fn room(open: &str) -> Option<Room> {
    let teams = TEAMS.lock();
    let mine = |t: &&Team| t.owner && t.status == "online" && t.peers.len() < MOST_PEOPLE;
    let team = teams.get(open).filter(mine).or_else(|| teams.values().find(mine))?;
    Some(Room { id: net::room_name(&team.code), code: team.code.clone(), here: team.peers.len() + 1, most: MOST_PEOPLE + 1 })
}
fn announce(teams: &BTreeMap<String, Team>) {
    #[cfg(desktop)]
    crate::discord::wake();
    emit("team", teams.iter().map(|(id, t)| public(id, t)).collect());
}
/// L'hôte dit à chacun qui est là.
fn tell_people(team: &Team) {
    let people = everyone(team);
    for p in &team.peers {
        let _ = p.out.send(Out::Message(json!({ "t": "people", "people": people })));
    }
}

// ───────────── La fiche ─────────────
fn state(bot_id: &str, team: &Team) -> Value {
    json!({ "botId": bot_id, "rev": team.rev, "ack": team.ack, "doc": team.doc })
}
/// Écrit la nouvelle version chez moi, puis la fait connaître : à l'interface, et à l'autre côté.
/// `from` : l'ami dont vient le changement ; il reçoit toujours une réponse.
fn commit(bot_id: &str, team: &mut Team, next: &Value, from: Option<(u32, Value)>) -> Res<()> {
    doc::write(bot_id, next)?;
    let now = doc::read(bot_id)?;
    if now != team.doc {
        team.rev += 1;
        team.doc = now;
        emit("teamDoc", state(bot_id, team));
        changed(&["cards"]);
    }
    if team.owner {
        for p in &mut team.peers {
            let set = doc::changes(&p.seen, &team.doc);
            let ack = from.as_ref().filter(|(id, _)| *id == p.id).map_or(Value::Null, |(_, seq)| seq.clone());
            if !ack.is_null() || !set.object().is_empty() {
                p.seen = team.doc.clone();
                let _ = p.out.send(Out::Message(json!({ "t": "doc", "set": set, "ack": ack })));
            }
        }
    } else {
        push(team);
    }
    Ok(())
}
/// Chez un ami : envoie ce que j'ai écrit, un changement à la fois.
fn push(team: &mut Team) {
    let Some(link) = team.link.as_ref().filter(|_| team.sent.is_none()) else { return };
    let mine = doc::changes(&team.known, &team.doc);
    if mine.object().is_empty() {
        return;
    }
    let seq = team.rev;
    let _ = link.send(Out::Message(json!({ "t": "edit", "seq": seq, "base": doc::part(&team.known, &mine), "mine": mine })));
    team.sent = Some((seq, team.doc.clone()));
}
/// L'interface enregistre : `base` est ce qu'elle montrait avant, `mine` ce que j'ai écrit.
pub fn edit(bot_id: &str, seq: &Value, base: &Value, mine: &Value) -> Res<Value> {
    let mut teams = TEAMS.lock();
    let team = teams.get_mut(bot_id).ok_or_else(|| fault("This character is no longer shared."))?;
    let now = doc::read(bot_id)?;
    let (base, mine) = (merge(now.clone(), base.clone()), merge(now.clone(), mine.clone()));
    team.ack = seq.clone();
    commit(bot_id, team, &merge3(&base, &mine, &now), None)?;
    Ok(state(bot_id, team))
}
pub fn read(bot_id: &str) -> Res<Value> {
    let teams = TEAMS.lock();
    teams.get(bot_id).map(|t| state(bot_id, t)).ok_or_else(|| fault("This character is no longer shared."))
}
/// Le champ où j'écris, montré aux autres.
pub fn at(bot_id: &str, field: &Value) {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(bot_id) else { return };
    let field = doc::clean_field(field);
    if team.field == field {
        return;
    }
    team.field = field;
    greet(team);
    announce(&teams);
}
/// Redit qui je suis.
fn greet(team: &Team) {
    if team.owner {
        tell_people(team);
    } else if let Some(link) = &team.link {
        let _ = link.send(Out::Message(json!({ "t": "me", "me": me(&team.field) })));
    }
}
/// La fiche ou ses images ont changé en dehors de l'éditeur : IA, import, version restaurée…
pub fn touched(bot_id: &str) {
    if SHARED_IDS.lock().as_ref().is_some_and(|ids| ids.contains(bot_id)) && let Some(line) = TOUCHED.lock().as_ref() {
        let _ = line.send(bot_id.to_owned());
    }
}
fn look_again(bot_id: &str) -> Res<()> {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(bot_id) else { return Ok(()) };
    let now = doc::read(bot_id)?;
    commit(bot_id, team, &now, None)?;
    let mine = doc::images(bot_id)?;
    if team.owner {
        if mine != team.images {
            team.images = mine;
            for p in &team.peers {
                let _ = p.out.send(Out::Message(json!({ "t": "images", "images": team.images })));
            }
        }
    } else {
        offer_images(bot_id, team, &mine)?;
    }
    Ok(())
}
/// Un bot reçu d'un ami ne part jamais sur mon compte Janitor.
pub fn may_publish(bot_id: &str) -> Res<()> {
    match one("SELECT owner_name FROM teams WHERE bot_id = ? AND role = 'friend'", args![bot_id])? {
        Some(row) => fail(format!("Only @{} can publish this character.", row["owner_name"].str())),
        None => Ok(()),
    }
}
pub fn may_remove_image(image_id: &str) -> Res<()> {
    match one("SELECT t.owner_name FROM teams t JOIN images i ON i.bot_id = t.bot_id WHERE i.id = ? AND t.role = 'friend' AND i.is_private = 0", args![image_id])? {
        Some(row) => fail(format!("Only @{} can delete the images of this character.", row["owner_name"].str())),
        None => Ok(()),
    }
}

// ───────────── Images ─────────────
/// Chez un ami : ce que je viens d'ajouter ou de choisir part chez l'hôte.
fn offer_images(bot_id: &str, team: &mut Team, mine: &[Value]) -> Res<()> {
    let Some(link) = &team.link else { return Ok(()) };
    let kept: HashSet<String> = team.images.iter().map(|i| i["id"].text()).collect();
    let folder = store::get_bot(bot_id)?["folder"].text();
    for image in mine {
        let id = image["id"].text();
        if let Some(theirs) = team.images.iter_mut().find(|i| i["id"] == image["id"]) {
            let patch = doc::clean_image_patch(&doc::changes(theirs, image));
            if !patch.object().is_empty() {
                *theirs = merge(theirs.clone(), patch.clone());
                let _ = link.send(Out::Message(json!({ "t": "image", "id": id, "patch": patch })));
            }
        } else if !kept.contains(&id) && team.asked.insert(id.clone()) {
            let bytes = std::fs::read(store::image_path(&folder, &store::get_image(&id)?)).unwrap_or_default();
            if bytes.is_empty() || bytes.len() > net::LARGEST_FILE {
                notify("warning", "This image is too big to share. The limit is 25 MB.");
            } else {
                let _ = link.send(Out::File(merge(image.clone(), json!({ "mediaUrl": "" })), bytes));
            }
        }
    }
    Ok(())
}
/// Chez un ami : la liste de l'hôte fait foi. Ce qui manque est demandé, ce qu'il a retiré s'en va.
fn take_images(bot_id: &str, team: &mut Team, list: &Value) -> Res<()> {
    let list: Vec<Value> = list.items().iter().take(200).filter_map(doc::clean_image).collect();
    let before: HashSet<String> = team.images.iter().map(|i| i["id"].text()).collect();
    let mine = doc::images(bot_id)?;
    for image in &list {
        let id = image["id"].text();
        match mine.iter().find(|m| m["id"] == image["id"]) {
            Some(m) => {
                let patch = doc::changes(m, image);
                if !patch.object().is_empty() {
                    store::update_image(&id, &patch)?;
                }
            }
            None => if team.asked.insert(id.clone()) && let Some(link) = &team.link {
                let _ = link.send(Out::Message(json!({ "t": "want", "id": id })));
            },
        }
    }
    for m in &mine {
        if before.contains(m["id"].str()) && !list.iter().any(|i| i["id"] == m["id"]) {
            store::remove_image(m["id"].str())?;
        }
    }
    team.images = list;
    changed(&["images", "cards"]);
    Ok(())
}
/// Range un fichier reçu. Il est relu comme une image : rien d'autre n'est écrit sur le disque.
fn keep_image(bot_id: &str, image: &Value, bytes: &[u8]) -> Res<()> {
    let ext = match picture::sniff(bytes) { "image/png" => "png", "image/jpeg" => "jpg", "image/webp" => "webp", _ => return fail("This file isn’t an image.") };
    if picture::decode(bytes).is_none() || one("SELECT 1 FROM images WHERE id = ?", args![image["id"]])?.is_some() {
        return fail("This image can’t be read.");
    }
    let folder = store::get_bot(bot_id)?["folder"].text();
    let name = store::free_image_name(&folder, image["slot"].str(), ext)?;
    std::fs::write(store::image_dir(&folder, false).join(&name), bytes)?;
    let mut extra = image.object();
    let chosen = extra.shift_remove("chosen").is_some_and(|c| c == true);
    extra.shift_remove("slot");
    store::add_image(bot_id, image["slot"].str(), &name, Value::Object(extra))?;
    if chosen {
        store::update_image(image["id"].str(), &json!({ "chosen": true }))?;
    }
    changed(&["images", "cards"]);
    Ok(())
}
/// L'image demandée par un ami, allégée : il la voit, l'original reste chez moi.
fn preview(bot_id: &str, id: &str) -> Res<(Value, Vec<u8>)> {
    let about = doc::images(bot_id)?.into_iter().find(|i| i["id"] == id).ok_or_else(|| fault("This image isn’t shared."))?;
    let folder = store::get_bot(bot_id)?["folder"].text();
    let bytes = std::fs::read(store::image_path(&folder, &store::get_image(id)?))?;
    let small = picture::thumbnail(&bytes, 1400).unwrap_or(bytes);
    Ok((about, small))
}

// ───────────── La conversation ─────────────
/// Fait vivre une connexion : lit, écrit et reçoit des fichiers en même temps, jusqu'à ce qu'un des trois s'arrête.
async fn talk(link: &Connection, mut write: SendStream, mut read: RecvStream, mut line: UnboundedReceiver<Out>, on_message: impl Fn(Value) -> Res<()>, on_file: impl Fn(Value, Vec<u8>) -> Res<()>) {
    let reading = async {
        while let Ok(message) = net::receive(&mut read).await {
            // Un message que je ne comprends pas n'arrête rien.
            if let Err(error) = on_message(message) {
                eprintln!("Shared character: {error}");
            }
        }
    };
    let writing = async {
        while let Some(out) = line.recv().await {
            let done = match out {
                Out::Message(m) => net::send(&mut write, &m).await,
                Out::File(about, bytes) => net::send_file(link, &about, &bytes).await,
                Out::Bye(m) => {
                    let _ = net::send(&mut write, &m).await;
                    let _ = write.finish();
                    // Laisse partir le dernier message.
                    let _ = timeout(Duration::from_secs(2), write.stopped()).await;
                    break;
                }
            };
            if done.is_err() {
                break;
            }
        }
    };
    let receiving = async {
        while let Ok(mut stream) = link.accept_uni().await {
            if let Ok(Ok((about, bytes))) = timeout(Duration::from_secs(180), net::receive_file(&mut stream)).await && let Err(error) = on_file(about, bytes) {
                eprintln!("Shared character: {error}");
            }
        }
    };
    tokio::select! { () = reading => {}, () = writing => {}, () = receiving => {} }
    link.close(0u32.into(), b"done");
}

// ───────────── L'hôte ─────────────
async fn host(bot_id: String, code: String) {
    let endpoint = loop {
        match net::open(Some(&code)).await {
            Ok(endpoint) => break endpoint,
            Err(error) => {
                eprintln!("{error}");
                set_status(&bot_id, "offline");
                sleep(15_000).await;
            }
        }
    };
    let watching = async {
        let mut relay = endpoint.home_relay_status();
        loop {
            let on = relay.get().iter().any(iroh::endpoint::RelayStatus::is_connected);
            set_status(&bot_id, if on { "online" } else { "connecting" });
            let _ = timeout(Duration::from_secs(20), relay.updated()).await;
        }
    };
    let answering = async {
        while let Some(incoming) = endpoint.accept().await {
            let bot_id = bot_id.clone();
            let code = code.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(Ok(link)) = timeout(Duration::from_secs(20), incoming.into_future()).await {
                    let _ = welcome(&bot_id, &code, link).await;
                }
            });
        }
    };
    tokio::select! { () = watching => {}, () = answering => {} }
}
/// Un visiteur : il prouve qu'il a le code, reçoit la fiche, puis travaille avec moi.
async fn welcome(bot_id: &str, code: &str, link: Connection) -> Res<()> {
    let (mut write, mut read) = timeout(Duration::from_secs(10), link.accept_bi()).await.map_err(|_| fault("No answer."))?.map_err(|_| fault("No answer."))?;
    let hello = timeout(Duration::from_secs(10), net::receive(&mut read)).await.map_err(|_| fault("No answer."))??;
    let refuse = async |why: &str, mut write: SendStream| {
        let _ = net::send(&mut write, &json!({ "t": "bye", "why": why })).await;
        let _ = write.finish();
        let _ = timeout(Duration::from_secs(3), write.stopped()).await;
        link.close(0u32.into(), b"refused");
    };
    if hello["t"] != "hello" || hello["proof"] != net::proof(code).as_str() {
        refuse("code", write).await;
        return Ok(());
    }
    if hello["v"] != VERSION {
        refuse("version", write).await;
        return Ok(());
    }
    let (out, line) = unbounded_channel();
    let id = NUMBER.fetch_add(1, Ordering::Relaxed);
    let who = clean_person(&hello["me"]);
    let name = who["name"].text();
    let first = {
        let mut teams = TEAMS.lock();
        match teams.get_mut(bot_id).filter(|t| t.peers.len() < MOST_PEOPLE) {
            Some(team) => {
                if team.peers.is_empty() {
                    // De quoi revenir en arrière si l'aide ne me plaît pas.
                    store::snapshot_local(bot_id, &format!("Before {name} joined"))?;
                }
                team.images = doc::images(bot_id)?;
                team.peers.push(Peer { id, who, out, seen: team.doc.clone() });
                tell_people(team);
                let first = json!({ "t": "welcome", "id": id, "doc": team.doc, "images": team.images, "people": everyone(team) });
                announce(&teams);
                Some(first)
            }
            None => None,
        }
    };
    let Some(first) = first else {
        refuse("full", write).await;
        return Ok(());
    };
    notify("info", format!("{name} joined “{}”.", store::get_bot(bot_id)?["title"].text()));
    changed(&["versions"]);
    if net::send(&mut write, &first).await.is_ok() {
        talk(&link, write, read, line, |m| from_friend(bot_id, id, &m), |about, bytes| {
            let image = doc::clean_image(&about).ok_or_else(|| fault("This image was refused."))?;
            if doc::images(bot_id)?.len() >= 200 {
                return fail("This character has too many images.");
            }
            keep_image(bot_id, &merge(image, json!({ "mediaUrl": "" })), &bytes)
        }).await;
    }
    let mut teams = TEAMS.lock();
    if let Some(team) = teams.get_mut(bot_id) {
        team.peers.retain(|p| p.id != id);
        tell_people(team);
        announce(&teams);
    }
    Ok(())
}
fn from_friend(bot_id: &str, id: u32, message: &Value) -> Res<()> {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(bot_id) else { return Ok(()) };
    match message["t"].str() {
        "edit" => {
            let now = doc::read(bot_id)?;
            let mine = doc::clean(&message["mine"]);
            // Sans base lisible, son texte se fusionne avec le mien au lieu de le remplacer.
            let base = doc::clean(&message["base"]);
            let (base, mine) = (merge(now.clone(), doc::part(&base, &mine)), merge(now.clone(), mine));
            commit(bot_id, team, &merge3(&base, &mine, &now), Some((id, message["seq"].clone())))
        }
        "me" => {
            if let Some(p) = team.peers.iter_mut().find(|p| p.id == id) {
                p.who = clean_person(&message["me"]);
            }
            tell_people(team);
            announce(&teams);
            Ok(())
        }
        "image" => {
            let known = doc::images(bot_id)?.iter().any(|i| i["id"] == message["id"]);
            let patch = doc::clean_image_patch(&message["patch"]);
            if known && !patch.object().is_empty() {
                store::update_image(message["id"].str(), &patch)?;
                changed(&["images", "cards"]);
            }
            Ok(())
        }
        "want" => {
            let Some(out) = team.peers.iter().find(|p| p.id == id).map(|p| p.out.clone()) else { return Ok(()) };
            let (bot_id, image) = (bot_id.to_owned(), message["id"].text());
            tauri::async_runtime::spawn_blocking(move || if let Ok((about, bytes)) = preview(&bot_id, &image) {
                let _ = out.send(Out::File(about, bytes));
            });
            Ok(())
        }
        _ => Ok(()),
    }
}

// ───────────── L'ami ─────────────
struct Visit {
    link: Connection,
    write: SendStream,
    read: RecvStream,
    welcome: Value,
}
enum Refusal {
    /// Rien à attendre : le partage est fini, ou l'app est trop ancienne.
    Over(&'static str),
    Lost(crate::error::AppError),
}
async fn knock(endpoint: &iroh::Endpoint, code: &str, field: &Value) -> Result<Visit, Refusal> {
    let gone = |_| Refusal::Lost(fault("The connection was lost. Try again."));
    let link = net::call(endpoint, code).await.map_err(Refusal::Lost)?;
    let (mut write, mut read) = link.open_bi().await.map_err(|_| gone(()))?;
    net::send(&mut write, &json!({ "t": "hello", "v": VERSION, "proof": net::proof(code), "me": me(field) })).await.map_err(|_| gone(()))?;
    let welcome = timeout(Duration::from_secs(20), net::receive(&mut read)).await.map_err(|_| gone(()))?.map_err(|_| gone(()))?;
    match (welcome["t"].str(), welcome["why"].str()) {
        ("welcome", _) => Ok(Visit { link, write, read, welcome }),
        (_, "version") => Err(Refusal::Over("Your two apps don’t have the same version. Update both, then join again.")),
        (_, "full") => Err(Refusal::Lost(fault("There are already too many people on this character."))),
        _ => Err(Refusal::Over("This invitation no longer works. Ask for a new one.")),
    }
}
/// Reste relié tant que l'app est ouverte. Une coupure se répare toute seule.
async fn friend(bot_id: String, code: String, endpoint: iroh::Endpoint, first: Option<Visit>) {
    let (mut next, mut pause) = (first, 3);
    loop {
        let visit = match next.take() {
            Some(visit) => Ok(visit),
            None => {
                set_status(&bot_id, "connecting");
                let field = TEAMS.lock().get(&bot_id).map_or(Value::Null, |t| t.field.clone());
                knock(&endpoint, &code, &field).await
            }
        };
        match visit {
            Ok(visit) => {
                pause = 3;
                if stay(&bot_id, visit).await {
                    return over(&bot_id).await;
                }
            }
            Err(Refusal::Over(why)) => {
                notify("warning", why);
                return over(&bot_id).await;
            }
            Err(Refusal::Lost(_)) => pause = (pause * 2).min(60),
        }
        set_status(&bot_id, "offline");
        sleep(pause * 1000).await;
    }
}
/// Vrai si l'hôte a mis fin au partage.
async fn stay(bot_id: &str, visit: Visit) -> bool {
    let (out, line) = unbounded_channel();
    let started = (|| {
        let mut teams = TEAMS.lock();
        let team = teams.get_mut(bot_id).ok_or_else(|| fault("Left."))?;
        team.link = Some(out);
        team.sent = None;
        team.asked.clear();
        team.status = "online";
        team.my_id = visit.welcome["id"].as_u64().unwrap_or(0) as u32;
        take_people(team, &visit.welcome["people"]);
        take_doc(bot_id, team, &visit.welcome["doc"], None)?;
        take_images(bot_id, team, &visit.welcome["images"])?;
        let mine = doc::images(bot_id)?;
        offer_images(bot_id, team, &mine)?;
        announce(&teams);
        Ok::<_, crate::error::AppError>(())
    })();
    if started.is_err() {
        return false;
    }
    let ended = AtomicBool::new(false);
    talk(&visit.link, visit.write, visit.read, line, |m| {
        if m["t"] == "bye" {
            ended.store(true, Ordering::Relaxed);
        }
        from_host(bot_id, &m)
    }, |about, bytes| {
        let image = doc::clean_image(&about).ok_or_else(|| fault("This image was refused."))?;
        // Seulement une image que l'hôte a annoncée.
        let expected = TEAMS.lock().get(bot_id).is_some_and(|t| t.images.iter().any(|i| i["id"] == image["id"]));
        if expected { keep_image(bot_id, &image, &bytes) } else { Ok(()) }
    }).await;
    if let Some(team) = TEAMS.lock().get_mut(bot_id) {
        team.link = None;
        team.sent = None;
        team.people.clear();
    }
    ended.load(Ordering::Relaxed)
}
fn take_people(team: &mut Team, people: &Value) {
    team.people = people.items().iter().take(MOST_PEOPLE + 1).map(|p| merge(clean_person(p), json!({ "id": p["id"].as_u64().unwrap_or(0), "owner": p["owner"].is_true() }))).collect();
    if let Some(name) = team.people.iter().find(|p| p["owner"] == true).map(|p| p["name"].text()) {
        team.owner_name = name;
    }
}
/// La version de l'hôte arrive. Ce que j'ai écrit entre-temps se pose dessus.
fn take_doc(bot_id: &str, team: &mut Team, set: &Value, ack: Option<u64>) -> Res<()> {
    let theirs = merge(team.known.clone(), doc::clean(set));
    let mine = doc::read(bot_id)?;
    let next = match team.sent.take() {
        // Il a reçu mon changement : il est dans sa version.
        Some((seq, sent)) if ack == Some(seq) => merge3(&sent, &mine, &theirs),
        // Pas encore : je refais chez moi ce qu'il fera en le recevant.
        Some((seq, sent)) => {
            let soon = merge3(&team.known, &sent, &theirs);
            let next = merge3(&sent, &mine, &soon);
            team.sent = Some((seq, soon));
            next
        }
        None => merge3(&merge(theirs.clone(), team.known.clone()), &mine, &theirs),
    };
    team.known = theirs;
    run("UPDATE teams SET known = ?, owner_name = ? WHERE bot_id = ?", args![json!({ "doc": team.known, "images": team.images }).to_string(), team.owner_name, bot_id])?;
    commit(bot_id, team, &next, None)
}
fn from_host(bot_id: &str, message: &Value) -> Res<()> {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(bot_id) else { return Ok(()) };
    match message["t"].str() {
        "doc" => take_doc(bot_id, team, &message["set"], message["ack"].as_u64()),
        "images" => take_images(bot_id, team, &message["images"]),
        "people" => {
            take_people(team, &message["people"]);
            announce(&teams);
            Ok(())
        }
        _ => Ok(()),
    }
}
/// Le partage est fini. Ma copie reste, je décide quand la supprimer.
async fn over(bot_id: &str) {
    let _ = run("UPDATE teams SET ended = 1 WHERE bot_id = ?", args![bot_id]);
    set_status(bot_id, "ended");
    let _ = secrets::drop_team_code(bot_id).await;
    let owner = TEAMS.lock().get(bot_id).map(|t| t.owner_name.clone()).unwrap_or_default();
    notify("info", format!("@{owner} stopped sharing this character. Your copy stays in My Characters."));
}

// ───────────── Commandes ─────────────
fn set_status(bot_id: &str, status: &'static str) {
    let mut teams = TEAMS.lock();
    if let Some(team) = teams.get_mut(bot_id).filter(|t| t.status != status) {
        team.status = status;
        announce(&teams);
    }
}
fn add(bot_id: &str, team: Team) {
    SHARED_IDS.lock().get_or_insert_default().insert(bot_id.to_owned());
    let mut teams = TEAMS.lock();
    if let Some(old) = teams.insert(bot_id.to_owned(), team).and_then(|t| t.task) {
        old.abort();
    }
    announce(&teams);
}
fn set_task(bot_id: &str, task: tauri::async_runtime::JoinHandle<()>) {
    match TEAMS.lock().get_mut(bot_id) {
        Some(team) => team.task = Some(task),
        None => task.abort(),
    }
}
/// Invite un ami sur ce bot : rend le lien. Le même tant que le partage dure.
pub async fn share(bot_id: &str) -> Res<Value> {
    store::get_bot(bot_id)?;
    may_share(bot_id)?;
    if !TEAMS.lock().contains_key(bot_id) {
        let code = net::new_code();
        secrets::set_team_code(bot_id, &code).await?;
        run("INSERT OR REPLACE INTO teams (bot_id, role, created_at) VALUES (?, 'owner', ?)", args![bot_id, now_iso()])?;
        let mut team = Team::new(true, String::new(), code.clone(), bot_id)?;
        team.images = doc::images(bot_id)?;
        add(bot_id, team);
        set_task(bot_id, tauri::async_runtime::spawn(host(bot_id.to_owned(), code)));
    }
    let teams = TEAMS.lock();
    teams.get(bot_id).map(|t| public(bot_id, t)).ok_or_else(|| fault("This character couldn’t be shared."))
}
fn may_share(bot_id: &str) -> Res<()> {
    match one("SELECT owner_name FROM teams WHERE bot_id = ? AND role = 'friend'", args![bot_id])? {
        Some(row) => fail(format!("Only @{} can invite people on this character.", row["owner_name"].str())),
        None => Ok(()),
    }
}
/// Entre avec un lien d'invitation, ou son code seul : crée ma copie du bot et rend son identifiant.
pub async fn join(text: &str) -> Res<Value> {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    let code = net::read_code(text).ok_or_else(|| fault("This isn’t an invitation. Copy the whole link your friend sent you."))?;
    if let Some(id) = TEAMS.lock().iter().find(|(_, t)| t.code == code && t.status != "ended").map(|(id, _)| id.clone()) {
        return Ok(json!(id));
    }
    let endpoint = net::open(None).await?;
    let visit = match knock(&endpoint, &code, &Value::Null).await {
        Ok(visit) => visit,
        Err(refusal) => {
            endpoint.close().await;
            return match refusal { Refusal::Over(why) => fail(why), Refusal::Lost(error) => Err(error) };
        }
    };
    let owner = visit.welcome["people"].items().iter().find(|p| p["owner"] == true).map(|p| doc::clean_name(p["name"].str())).unwrap_or_default();
    let doc = doc::clean(&visit.welcome["doc"]);
    let bot = store::create_bot(doc["title"].str(), "local", json!({ "chatName": doc["chatName"].str(), "personalityRaw": "" }))?;
    let id = bot["id"].text();
    doc::write(&id, &merge(doc::read(&id)?, doc.clone()))?;
    run("INSERT INTO teams (bot_id, role, owner_name, known, created_at) VALUES (?, 'friend', ?, ?, ?)", args![id, owner, json!({ "doc": doc, "images": [] }).to_string(), now_iso()])?;
    secrets::set_team_code(&id, &code).await?;
    let mut team = Team::new(false, owner, code.clone(), &id)?;
    team.known = doc;
    add(&id, team);
    set_task(&id, tauri::async_runtime::spawn(friend(id.clone(), code, endpoint, Some(visit))));
    changed(&["bots"]);
    Ok(json!(id))
}
/// L'hôte arrête : le code ne marche plus, chacun garde sa copie. Supprimer sa copie, chez un ami, c'est partir.
pub async fn stop(bot_id: &str) -> Res<()> {
    let team = TEAMS.lock().remove(bot_id);
    if let Some(ids) = SHARED_IDS.lock().as_mut() {
        ids.remove(bot_id);
    }
    if let Some(mut team) = team {
        if let Some(link) = &team.link {
            let _ = link.send(Out::Bye(json!({ "t": "later" })));
        }
        for p in team.peers.drain(..) {
            let _ = p.out.send(Out::Bye(json!({ "t": "bye", "why": "stopped" })));
        }
        // Laisse partir l'au revoir avant de couper.
        if let Some(task) = team.task.take() {
            tauri::async_runtime::spawn(async move {
                sleep(3000).await;
                task.abort();
            });
        }
        announce(&TEAMS.lock());
    }
    run("DELETE FROM teams WHERE bot_id = ?", args![bot_id])?;
    secrets::drop_team_code(bot_id).await
}
/// L'app se ferme : les autres le voient tout de suite. Le partage reprendra à la prochaine ouverture.
pub fn leave() {
    let mut told = false;
    for team in TEAMS.lock().values() {
        for out in team.peers.iter().map(|p| &p.out).chain(&team.link) {
            told |= out.send(Out::Bye(json!({ "t": "later" }))).is_ok();
        }
    }
    if told {
        std::thread::sleep(Duration::from_millis(300));
    }
}
/// Au démarrage : reprend les partages en cours.
pub fn start() {
    let (send, mut line) = unbounded_channel::<String>();
    *TOUCHED.lock() = Some(send);
    tauri::async_runtime::spawn(async move {
        while let Some(first) = line.recv().await {
            // Plusieurs écritures d'affilée n'en font qu'une.
            sleep(80).await;
            let mut ids = HashSet::from([first]);
            while let Ok(id) = line.try_recv() {
                ids.insert(id);
            }
            heavy(move || for id in ids {
                if let Err(error) = look_again(&id) {
                    eprintln!("Shared character: {error}");
                }
            }).await;
        }
    });
    tauri::async_runtime::spawn(async {
        if let Err(error) = resume().await {
            eprintln!("Shared characters: {error}");
        }
        // Mon nom ou mon avatar peut arriver après la connexion à Janitor.
        let mut before = Value::Null;
        loop {
            sleep(5000).await;
            let teams = TEAMS.lock();
            if teams.is_empty() {
                continue;
            }
            let now = me(&Value::Null);
            if now != before {
                teams.values().for_each(greet);
                announce(&teams);
                before = now;
            }
        }
    });
}
async fn resume() -> Res<()> {
    for row in all("SELECT * FROM teams", &[])? {
        let (id, owner) = (row["bot_id"].text(), row["role"] == "owner");
        let known: Value = serde_json::from_str(row["known"].str()).unwrap_or(Value::Null);
        let code = secrets::team_code(&id).await.ok().flatten();
        // Une base restaurée ailleurs n'a pas le code : il n'y a plus rien à partager.
        let ended = row["ended"] == 1 || code.is_none();
        if ended && owner {
            run("DELETE FROM teams WHERE bot_id = ?", args![id])?;
            continue;
        }
        let code = code.unwrap_or_default();
        let mut team = Team::new(owner, row["owner_name"].text(), code.clone(), &id)?;
        team.images = if owner { doc::images(&id)? } else { known["images"].items().to_vec() };
        team.known = doc::clean(&known["doc"]);
        if ended {
            team.status = "ended";
        }
        add(&id, team);
        if ended {
            continue;
        }
        let task = if owner {
            tauri::async_runtime::spawn(host(id.clone(), code))
        } else {
            let bot_id = id.clone();
            tauri::async_runtime::spawn(async move {
                match net::open(None).await {
                    Ok(endpoint) => friend(bot_id, code, endpoint, None).await,
                    Err(_) => set_status(&bot_id, "offline"),
                }
            })
        };
        set_task(&id, task);
    }
    Ok(())
}
