//! L'activité Discord (« Joue à Evanitor »). L'app parle au Discord ouvert sur cet ordinateur, par sa prise locale : aucun
//! compte, aucun jeton, rien d'autre ne part. Seulement une phrase sur ce que je fais, et le bouton vers GitHub.
//! Un bot que je partage devient une place à rejoindre : dans un salon, « + » propose d'inviter, comme pour un jeu.
//! Forme des messages : https://docs.discord.com/developers/topics/rpc
#[cfg(unix)]
use std::path::PathBuf;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde_json::{Value, json};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{Notify, mpsc::unbounded_channel};
use tokio::time::{Instant, timeout, timeout_at};

use crate::error::{Res, app as fault};
use crate::util::Js;
use crate::{invite, settings, team, update};

/// L'application « Evanitor » du portail développeur de Discord : un numéro public, pas un secret.
/// Vide : l'activité n'existe pas, et son réglage ne se montre pas. Le même numéro est dans tauri.conf.json (discord-<numéro>).
const APP_ID: &str = "1585698844325323046";

const HANDSHAKE: u32 = 0;
const FRAME: u32 = 1;
const CLOSE: u32 = 2;
const PING: u32 = 3;
const PONG: u32 = 4;
/// Discord accepte cinq changements par vingt secondes.
const PAUSE: Duration = Duration::from_secs(if cfg!(feature = "e2e") { 1 } else { 4 });
/// Discord fermé : on regarde de temps en temps s'il s'est ouvert.
const AGAIN: Duration = Duration::from_secs(if cfg!(feature = "e2e") { 2 } else { 20 });

/// Ma phrase, et le bot ouvert à l'écran.
static DOING: Mutex<(String, String)> = Mutex::new((String::new(), String::new()));
static CHANGED: LazyLock<Notify> = LazyLock::new(Notify::new);
static OPEN: AtomicBool = AtomicBool::new(false);
static SINCE: LazyLock<u64> = LazyLock::new(|| SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()));

fn app_id() -> String {
    #[cfg(feature = "e2e")]
    if let Ok(id) = std::env::var("JCS_DISCORD_ID") {
        return id;
    }
    APP_ID.to_owned()
}
fn wanted() -> bool {
    settings::get()["discordActivity"] == true
}
/// ready : l'app a son numéro Discord. open : Discord est ouvert et montre mon activité.
pub fn state() -> Value {
    json!({ "ready": !app_id().is_empty(), "open": OPEN.load(Ordering::Relaxed) })
}
/// L'interface dit ce que je fais, en une phrase.
pub fn doing(text: &str, bot_id: &str) {
    *DOING.lock() = (text.to_owned(), bot_id.to_owned());
    wake();
}
/// Quelque chose a pu changer : la page, le réglage, ou qui travaille avec moi.
pub fn wake() {
    CHANGED.notify_one();
}

// ───────────── Ce que Discord montre ─────────────
/// Discord veut de 2 à 128 caractères.
fn line(text: &str) -> Option<String> {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let short = if text.chars().count() > 128 { text.chars().take(127).chain(['…']).collect() } else { text };
    (short.chars().count() >= 2).then_some(short)
}
/// Discord refuse un bouton à moi en même temps que « Rejoindre » : le lien GitHub laisse sa place tant que je partage.
fn activity(doing: &str, room: Option<&team::Room>) -> Value {
    let mut out = json!({ "type": 0, "timestamps": { "start": *SINCE }, "instance": false });
    if let Some(text) = line(doing) {
        out["details"] = json!(text);
    }
    match room {
        Some(room) => {
            out["state"] = json!(if room.here > 1 { "Working together" } else { "Waiting for a friend" });
            out["party"] = json!({ "id": room.id, "size": [room.here, room.most] });
            out["secrets"] = json!({ "join": room.code });
        }
        None => out["buttons"] = json!([{ "label": "Open on GitHub", "url": update::HOME }]),
    }
    out
}
fn command(name: &str, args: &Value, event: Option<&str>) -> Value {
    let mut out = json!({ "cmd": name, "args": args, "nonce": uuid::Uuid::new_v4().to_string() });
    if let Some(event) = event {
        out["evt"] = json!(event);
    }
    out
}
fn show(activity: &Value) -> Value {
    command("SET_ACTIVITY", &json!({ "pid": std::process::id(), "activity": activity }), None)
}

// ───────────── La prise locale ─────────────
async fn send(to: &mut (impl AsyncWrite + Unpin), kind: u32, body: &Value) -> Res<()> {
    let body = serde_json::to_vec(body)?;
    let mut all = Vec::with_capacity(body.len() + 8);
    all.extend(kind.to_le_bytes());
    all.extend((body.len() as u32).to_le_bytes());
    all.extend(body);
    Ok(to.write_all(&all).await?)
}
async fn receive(from: &mut (impl AsyncRead + Unpin)) -> Res<(u32, Value)> {
    let (kind, size) = (from.read_u32_le().await?, from.read_u32_le().await?);
    if size > 1 << 20 {
        return Err(fault("Discord sent too much."));
    }
    let mut body = vec![0; size as usize];
    from.read_exact(&mut body).await?;
    Ok((kind, serde_json::from_slice(&body)?))
}
/// Discord, installé normalement, en Flatpak ou en Snap ; Vesktop aussi.
#[cfg(unix)]
fn sockets() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).into_iter().collect();
    // Un essai ne parle jamais à mon vrai Discord.
    if !cfg!(feature = "e2e") {
        roots.extend(["TMPDIR", "TMP", "TEMP"].iter().filter_map(std::env::var_os).map(PathBuf::from));
        roots.push("/tmp".into());
    }
    let inside = ["", "app/com.discordapp.Discord", "app/dev.vencord.Vesktop", ".flatpak/dev.vencord.Vesktop/xdg-run", "snap.discord"];
    roots.iter().flat_map(|root| inside.iter().flat_map(move |dir| (0..10).map(move |n| root.join(dir).join(format!("discord-ipc-{n}"))))).collect()
}
#[cfg(unix)]
async fn connect() -> Option<tokio::net::UnixStream> {
    for path in sockets() {
        if let Ok(pipe) = tokio::net::UnixStream::connect(path).await {
            return Some(pipe);
        }
    }
    None
}
#[cfg(windows)]
async fn connect() -> Option<tokio::net::windows::named_pipe::NamedPipeClient> {
    (0..10).find_map(|n| tokio::net::windows::named_pipe::ClientOptions::new().open(format!(r"\\.\pipe\discord-ipc-{n}")).ok())
}

/// Tant que Discord et le réglage restent ouverts. Quitter la conversation efface l'activité.
async fn talk(pipe: impl AsyncRead + AsyncWrite, id: &str, still: impl Fn() -> bool, now: impl Fn() -> Value, invited: impl Fn(&str)) -> Res<()> {
    let (mut read, mut write) = tokio::io::split(pipe);
    send(&mut write, HANDSHAKE, &json!({ "v": 1, "client_id": id })).await?;
    let (kind, hello) = timeout(Duration::from_secs(15), receive(&mut read)).await.map_err(|_| fault("Discord doesn’t answer."))??;
    if kind != FRAME || hello["evt"] != "READY" {
        return Err(fault(format!("Discord refused: {}", hello["message"].str())));
    }
    send(&mut write, FRAME, &command("SUBSCRIBE", &json!({}), Some("ACTIVITY_JOIN"))).await?;
    OPEN.store(true, Ordering::Relaxed);
    let (pings, mut to_answer) = unbounded_channel();
    let reading = async {
        loop {
            match receive(&mut read).await? {
                (PING, body) => { let _ = pings.send(body); }
                (CLOSE, body) => return Err(fault(format!("Discord closed: {}", body["message"].str()))),
                (FRAME, body) if body["evt"] == "ACTIVITY_JOIN" => invited(body["data"]["secret"].str()),
                (FRAME, body) if body["evt"] == "ERROR" => eprintln!("Discord: {}", body["data"]["message"].str()),
                _ => {}
            }
        }
    };
    let writing = async {
        let mut shown = Value::Null;
        let mut free = Instant::now();
        loop {
            if !still() {
                return send(&mut write, FRAME, &show(&Value::Null)).await;
            }
            let next = now();
            if next != shown && Instant::now() >= free {
                send(&mut write, FRAME, &show(&next)).await?;
                shown = next.clone();
                free = Instant::now() + PAUSE;
            }
            // Un changement trop rapproché attend son tour, puis seul le dernier part.
            let until = if next == shown { Instant::now() + Duration::from_secs(60) } else { free };
            tokio::select! {
                Some(body) = to_answer.recv() => send(&mut write, PONG, &body).await?,
                _ = timeout_at(until, CHANGED.notified()) => {}
            }
        }
    };
    tokio::select! { out = reading => out, out = writing => out }
}
fn now() -> Value {
    let (doing, bot_id) = DOING.lock().clone();
    activity(&doing, team::room(&bot_id).as_ref())
}
pub fn start() {
    let id = app_id();
    if id.is_empty() {
        return;
    }
    LazyLock::force(&SINCE);
    tauri::async_runtime::spawn(async move {
        loop {
            if !wanted() {
                CHANGED.notified().await;
                continue;
            }
            if let Some(pipe) = connect().await {
                let ended = talk(pipe, &id, wanted, now, invite::heard).await;
                OPEN.store(false, Ordering::Relaxed);
                if let Err(error) = ended {
                    eprintln!("Discord: {error}");
                }
            }
            if wanted() {
                tokio::time::sleep(AGAIN).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_button_or_one_room_never_both() {
        let alone = activity("Chatting with Mika", None);
        assert_eq!((alone["details"].str(), alone["buttons"][0]["url"].str()), ("Chatting with Mika", update::HOME));
        assert!(alone["secrets"].is_null() && alone["party"].is_null());
        let room = team::Room { id: "room".into(), code: "ABCD-EFGH-JKMN-PQRS".into(), here: 2, most: 9 };
        let shared = activity("Creating Mika", Some(&room));
        assert!(shared["buttons"].is_null());
        assert_eq!((shared["party"]["size"].clone(), shared["secrets"]["join"].str()), (json!([2, 9]), "ABCD-EFGH-JKMN-PQRS"));
    }
    #[test]
    fn lines_fit_discord() {
        assert_eq!(line(" a \n b "), Some("a b".into()));
        assert_eq!(line("a"), None);
        assert_eq!(line(&"é".repeat(300)).unwrap().chars().count(), 128);
    }
    /// Le numéro du code et celui qui ouvre l'app depuis Discord vont ensemble.
    #[test]
    fn same_id_everywhere() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let schemes = conf["plugins"]["deep-link"]["desktop"]["schemes"].items().to_vec();
        assert!(schemes.contains(&json!("evanitor")));
        assert_eq!(schemes.contains(&json!(format!("discord-{APP_ID}"))), !APP_ID.is_empty());
        assert_eq!(schemes.len(), if APP_ID.is_empty() { 1 } else { 2 });
    }
    /// Une conversation entière avec un faux Discord : poignée de main, activité, ping, invitation, puis tout s'efface.
    #[tokio::test]
    async fn a_whole_talk() {
        let (mine, mut theirs) = tokio::io::duplex(1 << 16);
        let on = std::sync::Arc::new(AtomicBool::new(true));
        let got = std::sync::Arc::new(Mutex::new(String::new()));
        let (still, heard) = (on.clone(), got.clone());
        let app = tokio::spawn(async move { talk(mine, "42", || still.load(Ordering::Relaxed), || json!({ "details": "Browsing" }), |code| *heard.lock() = code.to_owned()).await });
        assert_eq!(receive(&mut theirs).await.unwrap(), (HANDSHAKE, json!({ "v": 1, "client_id": "42" })));
        send(&mut theirs, FRAME, &json!({ "cmd": "DISPATCH", "evt": "READY", "data": {} })).await.unwrap();
        let subscribe = receive(&mut theirs).await.unwrap().1;
        assert_eq!((subscribe["cmd"].str(), subscribe["evt"].str()), ("SUBSCRIBE", "ACTIVITY_JOIN"));
        assert_eq!(receive(&mut theirs).await.unwrap().1["args"]["activity"]["details"], "Browsing");
        send(&mut theirs, PING, &json!({ "n": 7 })).await.unwrap();
        assert_eq!(receive(&mut theirs).await.unwrap(), (PONG, json!({ "n": 7 })));
        send(&mut theirs, FRAME, &json!({ "cmd": "DISPATCH", "evt": "ACTIVITY_JOIN", "data": { "secret": "ABCD-EFGH-JKMN-PQRS" } })).await.unwrap();
        while got.lock().is_empty() {
            tokio::task::yield_now().await;
        }
        assert_eq!(*got.lock(), "ABCD-EFGH-JKMN-PQRS");
        on.store(false, Ordering::Relaxed);
        wake();
        assert!(receive(&mut theirs).await.unwrap().1["args"]["activity"].is_null());
        app.await.unwrap().unwrap();
    }
}
