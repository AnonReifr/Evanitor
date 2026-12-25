//! Un bot, un lorebook ou des prompts à plusieurs. L'hôte (le propriétaire) garde la version qui fait foi ; un ami qui a le
//! code en a une copie. Chacun écrit chez soi tout de suite, puis les deux versions se fusionnent (merge.rs). Seul le
//! propriétaire publie. doc.rs dit ce qui se partage, net.rs comment ça voyage quand les deux apps sont ouvertes, away.rs
//! et post.rs comment ça attend l'autre quand il n'est pas là.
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
use crate::db::{all, one, run, transaction};
use crate::error::{Res, app as fault, fail};
use crate::janitor::auth;
use crate::util::{Js, heavy, merge, now_iso, now_ms, sleep};
use crate::{files, picture, secrets, store};

mod away;
mod doc;
mod lore;
pub mod merge;
mod net;
mod post;
pub mod prompts;
pub use net::read_code;

use self::doc::Kind;
use self::merge::merge3;

/// Changé quand deux versions de l'app ne se comprendraient plus.
const VERSION: i64 = 1;
const MOST_PEOPLE: usize = 8;
/// Le nom de l'hôte dans la boîte aux lettres ; un ami a un numéro tiré au hasard.
const OWNER: &str = "owner";
/// Changements d'un ami que l'hôte n'a peut-être pas encore vus : au-delà, seul le premier point commun compte.
const MOST_SENT: usize = 6;

/// Ce qui part vers l'autre app.
enum Out {
    Message(Value),
    File(Value, Vec<u8>),
    /// Dernier message, puis la connexion se ferme.
    Bye(Value),
}
struct Peer {
    id: u32,
    /// Son numéro dans la boîte aux lettres ; une app d'avant n'en a pas.
    member: Option<String>,
    who: Value,
    out: UnboundedSender<Out>,
    /// Ce qu'il a déjà reçu : seuls les champs changés repartent.
    seen: Value,
}
struct Team {
    kind: Kind,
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
    /// Mon numéro chez cet hôte, le même d'une ouverture à l'autre.
    member: String,
    /// Mes changements partis, dans l'ordre, avec ma version à ce moment-là : jusqu'à ce que l'hôte dise les avoir.
    sent: Vec<(u64, Value)>,
    /// Celui dont j'attends la réponse en direct.
    waiting: Option<u64>,
    // Chez l'hôte :
    /// Le dernier changement reçu de chaque ami : le même, par un autre chemin, ne compte pas deux fois.
    acks: BTreeMap<String, u64>,
    // Des deux côtés :
    /// La version de l'hôte que contient `doc` (chez lui) ou `known` (chez un ami). Une heure, qui ne recule jamais.
    ver: u64,
    mail: away::Mail,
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
    fn new(kind: Kind, owner: bool, owner_name: String, code: String, bot_id: &str) -> Res<Self> {
        Ok(Self {
            kind, owner, owner_name, code, status: "connecting", rev: 1, ack: Value::Null, doc: doc::read(kind, bot_id)?, field: Value::Null, peers: Vec::new(), link: None, my_id: 0, people: Vec::new(),
            known: json!({}), member: uuid::Uuid::new_v4().simple().to_string()[..16].to_owned(), sent: Vec::new(), waiting: None, acks: BTreeMap::new(), ver: 0, mail: away::Mail::default(),
            images: Vec::new(), asked: HashSet::new(), task: None,
        })
    }
    /// Qui je suis dans ce partage.
    fn mark(&self) -> &str {
        if self.owner { OWNER } else { &self.member }
    }
    /// Une version de plus de l'hôte.
    fn step(&mut self) {
        self.ver = (self.ver + 1).max(now_ms() as u64);
    }
    /// Ce qui doit survivre à la fermeture de l'app.
    fn remember(&self, id: &str) -> Res<()> {
        let mail = json!({ "ver": self.ver, "posted": self.mail.posted, "postedAt": self.mail.at });
        let known = if self.owner {
            merge(mail, json!({ "acks": self.acks }))
        } else {
            let sent: Vec<Value> = self.sent.iter().map(|(seq, doc)| json!({ "seq": seq, "doc": doc })).collect();
            merge(mail, json!({ "doc": self.known, "images": self.images, "member": self.member, "sent": sent }))
        };
        run("UPDATE teams SET known = ?, owner_name = ? WHERE id = ?", args![known.to_string(), self.owner_name, id]).map(drop)
    }
    fn recall(&mut self, known: &Value) {
        self.ver = known["ver"].as_u64().unwrap_or(0);
        self.mail.posted = known["posted"].as_u64().unwrap_or(0);
        self.mail.at = known["postedAt"].as_i64().unwrap_or(0);
        if self.owner {
            self.acks = known["acks"].object().into_iter().filter_map(|(k, v)| Some((k, v.as_u64()?))).collect();
            return;
        }
        self.known = doc::clean(self.kind, &known["doc"]);
        self.images = known["images"].items().to_vec();
        self.sent = known["sent"].items().iter().filter_map(|s| Some((s["seq"].as_u64()?, s["doc"].clone()))).collect();
        if let Some(member) = member(&known["member"]) {
            self.member = member;
        }
    }
}

fn member(v: &Value) -> Option<String> {
    v.as_str().filter(|t| t.len() == 16 && t.bytes().all(|b| b.is_ascii_hexdigit())).map(str::to_owned)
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
    // Sans l'hôte, ce que j'écris l'attend dans la boîte aux lettres.
    let status = if !team.owner && matches!(team.status, "offline" | "connecting") && post::online() { "away" } else { team.status };
    json!({ "id": bot_id, "kind": team.kind.name(), "role": if team.owner { "owner" } else { "friend" }, "owner": team.owner_name, "status": status, "link": if team.owner { json!(crate::invite::link(&team.code)) } else { Value::Null }, "people": people })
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
    let team = teams.get(open).filter(mine).or_else(|| teams.values().find(|t| t.kind == Kind::Bot && mine(t)))?;
    Some(Room { id: net::room_name(&team.code), code: team.code.clone(), here: team.peers.len() + 1, most: MOST_PEOPLE + 1 })
}
/// Qui je suis dans chacun de mes partages.
fn marks() -> BTreeMap<String, String> {
    TEAMS.lock().iter().map(|(id, t)| (id.clone(), t.mark().to_owned())).collect()
}
fn announce(teams: &BTreeMap<String, Team>) {
    #[cfg(desktop)]
    crate::discord::wake();
    emit("team", teams.iter().map(|(id, t)| public(id, t)).collect());
}
/// La boîte aux lettres vient de répondre, ou de se taire.
fn tell() {
    announce(&TEAMS.lock());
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
    json!({ "id": bot_id, "rev": team.rev, "ack": team.ack, "doc": team.doc })
}
/// Écrit la nouvelle version chez moi, puis la fait connaître : à l'interface, et à l'autre côté.
/// `from` : l'ami dont vient le changement ; il reçoit toujours une réponse.
fn commit(bot_id: &str, team: &mut Team, next: &Value, from: Option<(u32, Value)>) -> Res<()> {
    doc::write(team.kind, bot_id, next)?;
    let now = doc::read(team.kind, bot_id)?;
    let moved = now != team.doc;
    if moved {
        team.rev += 1;
        let before = std::mem::replace(&mut team.doc, now);
        if team.kind == Kind::Prompts {
            prompts::announce(&before, &team.doc, team.mark());
        }
        emit("teamDoc", state(bot_id, team));
        changed(team.kind.lists());
    }
    if team.owner {
        if moved {
            team.step();
            team.remember(bot_id)?;
            team.mail.soon(away::PAUSE);
        }
        for p in &mut team.peers {
            let set = doc::changes(&p.seen, &team.doc);
            let reply = from.as_ref().filter(|(id, _)| *id == p.id).map(|(_, seq)| seq.clone());
            if reply.is_some() || !set.object().is_empty() {
                p.seen = team.doc.clone();
                let ack = p.member.as_ref().and_then(|m| team.acks.get(m)).map(|n| json!(n)).or(reply).unwrap_or(Value::Null);
                let _ = p.out.send(Out::Message(json!({ "t": "doc", "set": set, "ack": ack, "ver": team.ver })));
            }
        }
    } else {
        push(bot_id, team)?;
        if moved && team.link.is_none() {
            team.mail.soon(away::PAUSE);
        }
    }
    Ok(())
}
/// Chez un ami : tout ce que l'hôte n'a pas encore. `was` : mes changements déjà partis, au cas où il en aurait reçu un sans
/// que je le sache ; il repart alors de celui-là, et rien ne compte deux fois.
fn my_edit(team: &mut Team) -> Option<(u64, Value)> {
    let mine = doc::changes(&team.known, &team.doc);
    if mine.object().is_empty() && team.sent.is_empty() {
        return None;
    }
    if team.sent.last().is_none_or(|(_, doc)| *doc != team.doc) {
        let seq = team.sent.last().map_or(0, |(seq, _)| seq + 1).max(now_ms() as u64);
        team.sent.push((seq, team.doc.clone()));
        if team.sent.len() > MOST_SENT {
            team.sent.remove(0);
        }
    }
    let (seq, before) = team.sent.split_last().map(|((seq, _), before)| (*seq, before))?;
    let was: Vec<Value> = before.iter().map(|(seq, doc)| { let mine = doc::changes(doc, &team.doc); json!({ "seq": seq, "base": doc::part(doc, &mine), "mine": mine }) }).collect();
    Some((seq, json!({ "t": "edit", "seq": seq, "base": doc::part(&team.known, &mine), "mine": mine, "was": was })))
}
/// En direct, un changement à la fois.
fn push(bot_id: &str, team: &mut Team) -> Res<()> {
    if team.link.is_none() || team.waiting.is_some() {
        return Ok(());
    }
    let Some((seq, message)) = my_edit(team) else { return Ok(()) };
    team.waiting = Some(seq);
    team.remember(bot_id)?;
    if let Some(link) = &team.link {
        let _ = link.send(Out::Message(message));
    }
    Ok(())
}
/// Ce que j'ai maintenant, à relire et à réécrire dans la même transaction : ce qui s'écrit au même moment (un import, une
/// version restaurée) attend son tour, au lieu d'être effacé par la fusion.
fn read_now(bot_id: &str, team: &Team) -> Res<Value> {
    let now = doc::read(team.kind, bot_id);
    // Essais : laisse à une autre écriture le temps de s'y glisser.
    #[cfg(feature = "e2e")]
    if let Some(ms) = std::env::var("JCS_SLOW_MERGE").ok().and_then(|t| t.parse().ok()) {
        std::thread::sleep(Duration::from_millis(ms));
    }
    now
}
/// Chez l'hôte : le changement d'un ami, arrivé en direct ou par la boîte aux lettres. Vrai s'il a changé quelque chose.
fn take_edit(bot_id: &str, team: &mut Team, message: &Value, member: Option<&str>, peer: Option<u32>) -> Res<bool> {
    let reply = peer.map(|id| (id, message["seq"].clone()));
    let (seq, last) = (message["seq"].as_u64().unwrap_or(0), member.and_then(|m| team.acks.get(m).copied()));
    if member.is_some() && last.is_some_and(|last| seq <= last) {
        transaction(|| { let now = read_now(bot_id, team)?; commit(bot_id, team, &now, reply) })?;
        return Ok(false);
    }
    let from = message["was"].items().iter().find(|w| last.is_some() && w["seq"].as_u64() == last).unwrap_or(message);
    // Dans la même écriture : un changement gardé est toujours un changement compté.
    let before = team.acks.clone();
    let done = transaction(|| {
        let now = read_now(bot_id, team)?;
        let mine = doc::from_friend(team.kind, &now, &from["mine"]);
        // Sans base lisible, son texte se fusionne avec le mien au lieu de le remplacer.
        let base = doc::part(&doc::from_friend(team.kind, &now, &from["base"]), &mine);
        let (base, mine) = (merge(now.clone(), base), merge(now.clone(), mine));
        let next = doc::tidy(team.kind, merge3(&base, &mine, &now), &now, &mine);
        if let Some(member) = member.filter(|m| team.acks.contains_key(*m) || team.acks.len() < 100) {
            team.acks.insert(member.to_owned(), seq);
        }
        commit(bot_id, team, &next, reply)?;
        // Même sans rien de neuf, il doit savoir que je l'ai.
        team.step();
        team.remember(bot_id)?;
        Ok(team.doc != now)
    });
    if done.is_err() {
        team.acks = before;
    }
    let news = done?;
    team.mail.soon(away::ANSWER);
    Ok(news)
}
/// L'interface enregistre : `base` est ce qu'elle montrait avant, `mine` ce que j'ai écrit.
pub fn edit(bot_id: &str, seq: &Value, base: &Value, mine: &Value) -> Res<Value> {
    let mut teams = TEAMS.lock();
    let team = teams.get_mut(bot_id).ok_or_else(|| fault("This is no longer shared."))?;
    transaction(|| {
        let now = read_now(bot_id, team)?;
        let (base, mine) = (merge(now.clone(), base.clone()), merge(now.clone(), mine.clone()));
        team.ack = seq.clone();
        let next = doc::tidy(team.kind, merge3(&base, &mine, &now), &now, &mine);
        commit(bot_id, team, &next, None)
    })?;
    Ok(state(bot_id, team))
}
pub fn read(bot_id: &str) -> Res<Value> {
    let teams = TEAMS.lock();
    teams.get(bot_id).map(|t| state(bot_id, t)).ok_or_else(|| fault("This is no longer shared."))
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
/// Un partage a changé en dehors de l'éditeur : import, version restaurée, relecture de Janitor…
pub fn touched(bot_id: &str) {
    if SHARED_IDS.lock().as_ref().is_some_and(|ids| ids.contains(bot_id)) && let Some(line) = TOUCHED.lock().as_ref() {
        let _ = line.send(bot_id.to_owned());
    }
}
fn look_again(bot_id: &str) -> Res<()> {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(bot_id) else { return Ok(()) };
    transaction(|| { let now = read_now(bot_id, team)?; commit(bot_id, team, &now, None) })?;
    let mine = doc::images(team.kind, bot_id)?;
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
/// Le propriétaire, si c'est un ami qui me l'a partagé.
fn host_of(id: &str) -> Res<Option<(String, Kind)>> {
    Ok(one("SELECT owner_name, kind FROM teams WHERE id = ? AND role = 'friend'", args![id])?.map(|row| (row["owner_name"].text(), Kind::of(row["kind"].str()).unwrap_or(Kind::Bot))))
}
/// Ce que je reçois d'un ami ne part jamais sur mon compte Janitor.
pub fn may_publish(id: &str) -> Res<()> {
    match host_of(id)? {
        Some((owner, kind)) => fail(format!("Only @{owner} can publish {}.", kind.said())),
        None => Ok(()),
    }
}
/// Les réglages d'un lorebook partent tout de suite sur Janitor : ils restent à son propriétaire.
pub fn may_set(id: &str) -> Res<()> {
    match host_of(id)? {
        Some((owner, kind)) => fail(format!("Only @{owner} can change the settings of {}.", kind.said())),
        None => Ok(()),
    }
}
pub fn may_remove_image(image_id: &str) -> Res<()> {
    match one("SELECT t.owner_name FROM teams t JOIN images i ON i.bot_id = t.id WHERE i.id = ? AND t.role = 'friend' AND i.is_private = 0", args![image_id])? {
        Some(row) => fail(format!("Only @{} can delete the images of this character.", row["owner_name"].str())),
        None => Ok(()),
    }
}

// ───────────── Images ─────────────
/// Chez un ami : ce que je viens d'ajouter ou de choisir part chez l'hôte.
fn offer_images(bot_id: &str, team: &mut Team, mine: &[Value]) -> Res<()> {
    // Un lorebook et des prompts n'ont ni image ni dossier.
    let Some(link) = team.link.as_ref().filter(|_| team.kind == Kind::Bot) else { return Ok(()) };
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
    let mine = doc::images(team.kind, bot_id)?;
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
    let about = doc::images(Kind::Bot, bot_id)?.into_iter().find(|i| i["id"] == id).ok_or_else(|| fault("This image isn’t shared."))?;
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
                eprintln!("Sharing: {error}");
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
                eprintln!("Sharing: {error}");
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
    // Une app d'avant les lorebooks partagés en ferait un bot vide.
    let kind = TEAMS.lock().get(bot_id).map_or(Kind::Bot, |t| t.kind);
    if hello["v"] != VERSION || (kind != Kind::Bot && !hello["kinds"].items().iter().any(|k| k == kind.name())) {
        refuse("version", write).await;
        return Ok(());
    }
    let (out, line) = unbounded_channel();
    let id = NUMBER.fetch_add(1, Ordering::Relaxed);
    let who = clean_person(&hello["me"]);
    let member = member(&hello["member"]);
    let name = who["name"].text();
    let first = {
        let mut teams = TEAMS.lock();
        match teams.get_mut(bot_id).filter(|t| t.peers.len() < MOST_PEOPLE) {
            Some(team) => {
                if team.peers.is_empty() && kind == Kind::Bot {
                    // De quoi revenir en arrière si l'aide ne me plaît pas.
                    store::snapshot_local(bot_id, &format!("Before {name} joined"))?;
                }
                team.images = doc::images(kind, bot_id)?;
                let ack = member.as_ref().and_then(|m| team.acks.get(m)).copied();
                team.peers.push(Peer { id, member, who, out, seen: team.doc.clone() });
                tell_people(team);
                let first = json!({ "t": "welcome", "id": id, "kind": kind.name(), "doc": team.doc, "images": team.images, "people": everyone(team), "ack": ack, "ver": team.ver });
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
    notify("info", format!("{name} joined “{}”.", doc::title(kind, bot_id)?));
    changed(&["versions"]);
    if net::send(&mut write, &first).await.is_ok() {
        talk(&link, write, read, line, |m| from_friend(bot_id, id, &m), |about, bytes| {
            let image = doc::clean_image(&about).ok_or_else(|| fault("This image was refused."))?;
            if kind != Kind::Bot || doc::images(kind, bot_id)?.len() >= 200 {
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
            let member = team.peers.iter().find(|p| p.id == id).and_then(|p| p.member.clone());
            take_edit(bot_id, team, message, member.as_deref(), Some(id)).map(drop)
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
            let known = doc::images(team.kind, bot_id)?.iter().any(|i| i["id"] == message["id"]);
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
async fn knock(endpoint: &iroh::Endpoint, code: &str, field: &Value, member: &str) -> Result<Visit, Refusal> {
    let gone = |_| Refusal::Lost(fault("The connection was lost. Try again."));
    let link = net::call(endpoint, code).await.map_err(Refusal::Lost)?;
    let (mut write, mut read) = link.open_bi().await.map_err(|_| gone(()))?;
    net::send(&mut write, &json!({ "t": "hello", "v": VERSION, "proof": net::proof(code), "me": me(field), "member": member, "kinds": Kind::ALL })).await.map_err(|_| gone(()))?;
    let welcome = timeout(Duration::from_secs(20), net::receive(&mut read)).await.map_err(|_| gone(()))?.map_err(|_| gone(()))?;
    match (welcome["t"].str(), welcome["why"].str()) {
        ("welcome", _) => Ok(Visit { link, write, read, welcome }),
        (_, "version") => Err(Refusal::Over("Your two apps don’t have the same version. Update both, then join again.")),
        (_, "full") => Err(Refusal::Lost(fault("There are already too many people here."))),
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
                let (field, member) = TEAMS.lock().get(&bot_id).map(|t| (t.field.clone(), t.member.clone())).unwrap_or_default();
                knock(&endpoint, &code, &field, &member).await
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
        team.waiting = None;
        team.asked.clear();
        team.status = "online";
        team.my_id = visit.welcome["id"].as_u64().unwrap_or(0) as u32;
        take_people(team, &visit.welcome["people"]);
        take_doc(bot_id, team, &visit.welcome["doc"], visit.welcome["ack"].as_u64(), visit.welcome["ver"].as_u64())?;
        take_images(bot_id, team, &visit.welcome["images"])?;
        let mine = doc::images(team.kind, bot_id)?;
        offer_images(bot_id, team, &mine)?;
        announce(&teams);
        Ok::<_, crate::error::AppError>(())
    })();
    let ended = AtomicBool::new(false);
    if let Err(error) = &started {
        eprintln!("Sharing: {error}");
        visit.link.close(0u32.into(), b"failed");
    } else {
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
    }
    if let Some(team) = TEAMS.lock().get_mut(bot_id) {
        team.link = None;
        team.waiting = None;
        team.people.clear();
        // Ce qui n'est pas arrivé passe par la boîte aux lettres.
        team.mail.soon(away::ANSWER);
    }
    let ended = ended.load(Ordering::Relaxed);
    if !ended {
        // L'hôte a pu partir en laissant une lettre avant que la coupure se voie.
        away::again(bot_id);
    }
    ended
}
fn take_people(team: &mut Team, people: &Value) {
    team.people = people.items().iter().take(MOST_PEOPLE + 1).map(|p| merge(clean_person(p), json!({ "id": p["id"].as_u64().unwrap_or(0), "owner": p["owner"].is_true() }))).collect();
    if let Some(name) = team.people.iter().find(|p| p["owner"] == true).map(|p| p["name"].text()) {
        team.owner_name = name;
    }
}
/// La version de l'hôte arrive. Ce que j'ai écrit entre-temps se pose dessus. `ack` : le dernier de mes changements qu'il a.
fn take_doc(bot_id: &str, team: &mut Team, set: &Value, ack: Option<u64>, ver: Option<u64>) -> Res<()> {
    let before = (team.known.clone(), team.sent.clone(), team.waiting, team.ver);
    let done = transaction(|| settle(bot_id, team, set, ack, ver));
    if done.is_err() {
        (team.known, team.sent, team.waiting, team.ver) = before;
    }
    done
}
fn settle(bot_id: &str, team: &mut Team, set: &Value, ack: Option<u64>, ver: Option<u64>) -> Res<()> {
    let theirs = merge(team.known.clone(), doc::clean(team.kind, set));
    let mine = read_now(bot_id, team)?;
    // Le point commun : ma version qu'il a reçue, sinon la sienne d'avant.
    let has = ack.and_then(|ack| team.sent.iter().rposition(|(seq, _)| *seq <= ack));
    let mut base = has.map_or_else(|| merge(theirs.clone(), team.known.clone()), |i| team.sent[i].1.clone());
    team.sent.drain(..has.map_or(0, |i| i + 1));
    // Ceux qu'il n'a pas encore : je refais chez moi ce qu'il fera en les recevant.
    let mut soon = theirs.clone();
    for (_, doc) in &mut team.sent {
        soon = merge3(&base, doc, &soon);
        base = std::mem::replace(doc, soon.clone());
    }
    let next = merge3(&base, &mine, &soon);
    if ack.is_some_and(|ack| team.waiting.is_some_and(|seq| seq <= ack)) {
        team.waiting = None;
    }
    team.known = theirs;
    team.ver = team.ver.max(ver.unwrap_or(0));
    team.remember(bot_id)?;
    commit(bot_id, team, &next, None)
}
fn from_host(bot_id: &str, message: &Value) -> Res<()> {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(bot_id) else { return Ok(()) };
    match message["t"].str() {
        "doc" => take_doc(bot_id, team, &message["set"], message["ack"].as_u64(), message["ver"].as_u64()),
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
    let _ = run("UPDATE teams SET ended = 1 WHERE id = ?", args![bot_id]);
    set_status(bot_id, "ended");
    post::unwatch(bot_id);
    let _ = secrets::drop_team_code(bot_id).await;
    let Some((owner, kind)) = TEAMS.lock().get(bot_id).map(|t| (t.owner_name.clone(), t.kind)) else { return };
    notify("info", format!("@{owner} stopped sharing {}. Your copy stays here.", kind.said()));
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
    if team.status != "ended" && let Err(error) = post::watch(bot_id, &team.code) {
        eprintln!("Mailbox: {error}");
    }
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
/// Invite un ami : rend le lien. Le même tant que le partage dure.
pub async fn share(kind: &str, id: &str) -> Res<Value> {
    let kind = Kind::of(kind).ok_or_else(|| fault("This can’t be shared."))?;
    if let Some((owner, kind)) = host_of(id)? {
        return fail(format!("Only @{owner} can invite people on {}.", kind.said()));
    }
    if !TEAMS.lock().contains_key(id) {
        if kind == Kind::Lorebook {
            lore::prepare(id)?;
        }
        if doc::read(kind, id)?.to_string().len() > 3 * 1024 * 1024 {
            return fail("This is too big to share. The limit is 3 MB of text.");
        }
        let code = net::new_code();
        secrets::set_team_code(id, &code).await?;
        run("INSERT OR REPLACE INTO teams (id, kind, role, created_at) VALUES (?, ?, 'owner', ?)", args![id, kind.name(), now_iso()])?;
        let mut team = Team::new(kind, true, String::new(), code.clone(), id)?;
        team.images = doc::images(kind, id)?;
        team.step();
        team.mail.soon(away::ANSWER);
        add(id, team);
        set_task(id, tauri::async_runtime::spawn(host(id.to_owned(), code)));
    }
    let teams = TEAMS.lock();
    teams.get(id).map(|t| public(id, t)).ok_or_else(|| fault("This couldn’t be shared."))
}
/// Entre avec un lien d'invitation, ou son code seul : crée ma copie. Rend ce que c'est, et son identifiant.
pub async fn join(text: &str) -> Res<Value> {
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _one = ONE.lock().await;
    let code = net::read_code(text).ok_or_else(|| fault("This isn’t an invitation. Copy the whole link your friend sent you."))?;
    if let Some(found) = TEAMS.lock().iter().find(|(_, t)| t.code == code && t.status != "ended").map(|(id, t)| json!({ "id": id, "kind": t.kind.name() })) {
        return Ok(found);
    }
    let endpoint = net::open(None).await?;
    let me = uuid::Uuid::new_v4().simple().to_string()[..16].to_owned();
    // L'hôte répond tout de suite s'il est là ; sinon, ce qu'il a laissé dans la boîte aux lettres suffit pour commencer.
    let (visit, first) = {
        let calling = knock(&endpoint, &code, &Value::Null, &me);
        tokio::pin!(calling);
        let left = async {
            sleep(4000).await;
            match post::peek(&code).await { Some(letter) => letter, None => std::future::pending().await }
        };
        tokio::select! { visit = &mut calling => (Some(visit), Value::Null), letter = left => (None, letter) }
    };
    let (visit, first) = match (visit, first) {
        // Injoignable : la boîte aux lettres reste à lire avant de renoncer.
        (Some(Err(Refusal::Lost(error))), _) => match post::peek(&code).await { Some(letter) => (None, letter), None => (Some(Err(Refusal::Lost(error))), Value::Null) },
        found => found,
    };
    let (visit, first) = match visit {
        Some(Ok(visit)) => { let first = merge(visit.welcome.clone(), json!({ "who": visit.welcome["people"].items().iter().find(|p| p["owner"] == true).map(|p| p["name"].clone()) })); (Some(visit), first) }
        Some(Err(refusal)) => {
            endpoint.close().await;
            return match refusal { Refusal::Over(why) => fail(why), Refusal::Lost(error) => Err(error) };
        }
        None => (None, first),
    };
    let kind = Kind::of(first["kind"].as_str().unwrap_or("bot")).filter(|_| first["t"] != "end");
    let Some(kind) = kind else {
        endpoint.close().await;
        return fail("This invitation no longer works. Ask for a new one.");
    };
    let owner = doc::clean_name(first["who"].str());
    let doc = doc::clean(kind, &first["doc"]);
    let id = doc::make(kind, &doc)?;
    run("INSERT INTO teams (id, kind, role, owner_name, created_at) VALUES (?, ?, 'friend', ?, ?)", args![id, kind.name(), owner, now_iso()])?;
    secrets::set_team_code(&id, &code).await?;
    let mut team = Team::new(kind, false, owner, code.clone(), &id)?;
    team.known = doc;
    team.member = me;
    team.ver = first["ver"].as_u64().unwrap_or(0);
    team.remember(&id)?;
    add(&id, team);
    set_task(&id, tauri::async_runtime::spawn(friend(id.clone(), code, endpoint, visit)));
    changed(if kind == Kind::Bot { &["bots"] } else { kind.lists() });
    Ok(json!({ "id": id, "kind": kind.name() }))
}
/// L'hôte arrête : le code ne marche plus, chacun garde sa copie. Supprimer sa copie, chez un ami, c'est partir.
pub async fn stop(bot_id: &str) -> Res<()> {
    away::end(bot_id);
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
    run("DELETE FROM teams WHERE id = ?", args![bot_id])?;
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
    let letters = away::last();
    if told {
        std::thread::sleep(Duration::from_millis(300));
    }
    // Mes derniers mots partent avant que l'app se ferme ; sans réponse, ils partiront à la prochaine ouverture.
    for _ in 0..25 {
        if post::kept(&letters) || !post::online() {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}
/// L'app passe derrière une autre : un téléphone peut la fermer sans prévenir.
pub fn post() {
    away::last();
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
                    eprintln!("Sharing: {error}");
                }
            }).await;
        }
    });
    tauri::async_runtime::spawn(async {
        if let Err(error) = resume().await {
            eprintln!("Sharing: {error}");
        }
        tauri::async_runtime::spawn(away::watch());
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
        // L'un qui ne se lit plus n'empêche pas les autres.
        if let Err(error) = resume_one(&row).await {
            eprintln!("Sharing: {error}");
        }
    }
    Ok(())
}
async fn resume_one(row: &Value) -> Res<()> {
    let (id, owner) = (row["id"].text(), row["role"] == "owner");
    let kind = Kind::of(row["kind"].str()).ok_or_else(|| fault("Unknown kind."))?;
    let known: Value = serde_json::from_str(row["known"].str()).unwrap_or(Value::Null);
    let code = secrets::team_code(&id).await.ok().flatten();
    // Une base restaurée ailleurs n'a pas le code : il n'y a plus rien à partager.
    let ended = row["ended"] == 1 || code.is_none();
    if ended && owner {
        run("DELETE FROM teams WHERE id = ?", args![id])?;
        return Ok(());
    }
    let code = code.unwrap_or_default();
    let mut team = Team::new(kind, owner, row["owner_name"].text(), code.clone(), &id)?;
    team.recall(&known);
    if owner {
        team.images = doc::images(kind, &id)?;
        if team.ver == 0 {
            team.step();
        }
    }
    if ended {
        team.status = "ended";
        add(&id, team);
        return Ok(());
    }
    team.remember(&id)?;
    team.mail.soon(away::PAUSE);
    add(&id, team);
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
    Ok(())
}
