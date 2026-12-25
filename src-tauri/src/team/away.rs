//! Ce que l'autre n'a pas pu recevoir en direct l'attend dans la boîte aux lettres (post.rs). L'hôte y laisse sa version
//! entière et le dernier changement reçu de chacun ; un ami, ses changements que l'hôte n'a pas encore. Chacun ouvre l'app
//! quand il veut : la fusion est la même qu'en direct. Les images attendent que les deux soient là.
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::doc::{self, Kind};
use super::{OWNER, TEAMS, Team, member, my_edit, over, post, take_doc, take_edit};
use crate::core::{changed, notify};
use crate::error::Res;
use crate::janitor::auth;
use crate::store;
use crate::util::{Js, now_ms, sleep};

/// Une lettre part quand je m'arrête d'écrire, sinon au plus tard une minute après. Un téléphone ferme ses apps sans prévenir.
pub const PAUSE: Duration = Duration::from_secs(if cfg!(feature = "e2e") { 1 } else if cfg!(mobile) { 3 } else { 8 });
const AT_MOST: Duration = Duration::from_secs(if cfg!(mobile) { 20 } else { 60 });
/// L'autre attend de savoir.
pub const ANSWER: Duration = Duration::from_secs(1);
/// Les relais effacent ce qui est trop vieux : une lettre encore utile repart à temps.
const RENEW: i64 = 7 * 86_400_000;
/// Pas de nouvelle annonce pour chaque phrase.
const QUIET: Duration = Duration::from_secs(600);

#[derive(Default)]
pub struct Mail {
    /// À envoyer à cette heure, et au plus tard à celle-là.
    due: Option<(Instant, Instant)>,
    /// En route : ses messages, et la version qu'elle contient.
    going: Option<(Vec<String>, u64)>,
    /// La dernière version gardée par un relais, et quand.
    pub posted: u64,
    pub at: i64,
    /// Dont j'ai déjà annoncé l'aide.
    told: BTreeMap<String, Instant>,
}
impl Mail {
    pub fn soon(&mut self, pause: Duration) {
        let now = Instant::now();
        let last = self.due.map_or(now + AT_MOST, |(_, last)| last);
        self.due = Some(((now + pause).min(last), last));
    }
    fn stale(&self) -> bool {
        now_ms() - self.at > RENEW
    }
}
/// Dépose ma lettre si elle dit quelque chose de neuf.
fn send(id: &str, team: &mut Team) -> Res<()> {
    team.mail.due = None;
    let who = doc::clean_name(auth::state()["username"].str());
    let (slot, version, letter) = if team.owner {
        let letter = json!({ "t": "doc", "kind": team.kind.name(), "ver": team.ver, "doc": team.doc, "acks": team.acks, "who": who });
        (OWNER.to_owned(), team.ver, letter)
    } else {
        if team.link.is_some() && team.waiting.is_none() {
            return Ok(());
        }
        let Some((seq, mut letter)) = my_edit(team) else { return Ok(()) };
        letter["who"] = json!(who);
        (team.member.clone(), seq, letter)
    };
    if version == team.mail.posted && !team.mail.stale() {
        return Ok(());
    }
    // D'abord chez moi : ce qui est parti est toujours connu, même si l'app se ferme.
    team.remember(id)?;
    team.mail.going = Some((post::put(id, &slot, &letter)?, version));
    Ok(())
}
fn round() {
    if !post::online() {
        return;
    }
    let now = Instant::now();
    for (id, team) in TEAMS.lock().iter_mut().filter(|(_, t)| t.status != "ended") {
        if let Some((_, version)) = team.mail.going.take_if(|(ids, _)| post::kept(ids)) {
            (team.mail.posted, team.mail.at) = (version, now_ms());
            let _ = team.remember(id);
        }
        if team.mail.due.is_some_and(|(due, _)| now >= due) && let Err(error) = send(id, team) {
            eprintln!("Mailbox: {error}");
        }
    }
}
pub async fn watch() {
    loop {
        sleep(500).await;
        round();
    }
}
/// L'app se ferme, ou passe derrière une autre sur un téléphone : tout part maintenant. Rend ce qu'il faut voir gardé.
pub fn last() -> Vec<String> {
    if !post::online() {
        return Vec::new();
    }
    let mut all = Vec::new();
    for (id, team) in TEAMS.lock().iter_mut().filter(|(_, t)| t.status != "ended") {
        if (team.mail.due.is_some() || team.waiting.is_some()) && let Err(error) = send(id, team) {
            eprintln!("Mailbox: {error}");
        }
        all.extend(team.mail.going.iter().flat_map(|(ids, _)| ids.clone()));
    }
    all
}
/// Le partage est fini, ou je m'en vais : ma case ne garde rien. L'hôte vide aussi celles de ses amis.
pub fn end(id: &str) {
    let Some((owner, me, posted)) = TEAMS.lock().get(id).filter(|t| t.status != "ended").map(|t| (t.owner, t.member.clone(), t.mail.posted > 0 || t.mail.going.is_some())) else { return };
    // Un ami qui n'a rien laissé n'a rien à vider.
    let mut slots: Vec<String> = (owner || posted).then(|| if owner { OWNER.to_owned() } else { me }).into_iter().collect();
    if owner {
        slots.extend(post::slots(id).into_iter().filter(|s| s != OWNER));
    }
    for slot in slots {
        if let Err(error) = post::put(id, &slot, &json!({ "t": "end" })) {
            eprintln!("Mailbox: {error}");
        }
    }
    post::unwatch(id);
}

// ───────────── Une lettre arrive ─────────────
/// La dernière lettre de l'hôte, arrivée pendant que nous étions reliés.
pub fn again(id: &str) {
    if let Some(last) = post::latest(id, OWNER) {
        letter(id, OWNER, &last);
    }
}
pub fn letter(id: &str, slot: &str, letter: &Value) {
    if let Err(error) = open(id, slot, letter) {
        eprintln!("Mailbox: {error}");
    }
}
fn open(id: &str, slot: &str, letter: &Value) -> Res<()> {
    let mut teams = TEAMS.lock();
    let Some(team) = teams.get_mut(id).filter(|t| t.status != "ended") else { return Ok(()) };
    if team.owner {
        let Some(who) = member(&json!(slot)).filter(|_| letter["t"] == "edit") else { return Ok(()) };
        if team.acks.get(&who).is_some_and(|last| letter["seq"].as_u64().unwrap_or(0) <= *last) {
            return Ok(());
        }
        let name = doc::clean_name(letter["who"].str());
        let fresh = team.mail.told.get(&who).is_none_or(|at| at.elapsed() > QUIET);
        if fresh && team.kind == Kind::Bot {
            // De quoi revenir en arrière si l'aide ne me plaît pas.
            store::snapshot_local(id, &format!("Before {name}’s changes"))?;
            changed(&["versions"]);
        }
        let news = take_edit(id, team, letter, Some(&who), None)?;
        if news && fresh && team.kind != Kind::Prompts {
            team.mail.told.insert(who, Instant::now());
            notify("info", format!("{name} worked on “{}”.", doc::title(team.kind, id)?));
        }
        return Ok(());
    }
    if slot != OWNER {
        return Ok(());
    }
    if letter["t"] == "end" {
        let id = id.to_owned();
        if let Some(task) = team.task.take() {
            task.abort();
        }
        drop(teams);
        tauri::async_runtime::spawn(async move { over(&id).await });
        return Ok(());
    }
    // En direct, l'hôte dit déjà tout ; une lettre plus vieille que ce que je sais n'apprend rien.
    let version = letter["ver"].as_u64().unwrap_or(0);
    if team.link.is_some() || version <= team.ver {
        return Ok(());
    }
    team.owner_name = doc::clean_name(letter["who"].str());
    let ack = letter["acks"][team.member.as_str()].as_u64();
    take_doc(id, team, &letter["doc"], ack, Some(version))?;
    team.mail.soon(PAUSE);
    Ok(())
}
