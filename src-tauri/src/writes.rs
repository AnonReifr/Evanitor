//! Toute écriture distante passe par deux temps : prepare() calcule le diff et rend un jeton,
//! commit(jeton) envoie. Le jeton n'est créé qu'ici, sert une fois et expire après 10 minutes.
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::LazyLock;

use parking_lot::Mutex;
use serde_json::{Map, Value, json};

use crate::core::{changed, emit, notify};
use crate::error::{AppError, Res, app, fail};
use crate::exports::final_bio;
use crate::janitor::ops::{MEDIA_ROOT, Remote, read_remote, refresh_folder, sync_bots, sync_lorebooks};
use crate::janitor::pages::{open_form, wait_for_save};
use crate::janitor::protocol::{Upload, create_folder, delete_media, link_script, move_file, official_tags, rename_media, set_bot_settings, set_public, upload_avatar, upload_file};
use crate::rules::bio::{Context, escape_html, image_ref, missing_images};
use crate::rules::lint::{count_images, lint_ages, uses_perso};
use crate::rules::sheet::{MAX_TAGS, compose_personality};
use crate::store;
use crate::util::{Js, merge, mime_of, new_id, now_iso, now_ms, to_list};

const FIELDS: [(&str, &str); 15] = [
    ("title", "Title"), ("chatName", "Chat name"), ("bio", "Bio"), ("tags", "Tags"), ("customTags", "Custom tags"), ("nsfw", "Content rating"), ("personality", "Personality"),
    ("scenario", "Scenario"), ("greetings", "Initial messages"), ("exampleDialogs", "Example dialogs"), ("visibility", "Visibility"),
    ("showDefinition", "Show definition"), ("allowProxy", "Proxy"), ("music", "Music"), ("lorebooks", "Lorebooks"),
];
/// Acceptés par Janitor sans sa vérification humaine. Tout le reste passe par son formulaire.
const DIRECT: [&str; 4] = ["visibility", "showDefinition", "allowProxy", "lorebooks"];
/// Janitor n'accepte une musique que si la fiche porte ce tag personnalisé.
const MUSIC_TAG: &str = "musicmania2";

fn label(field: &str) -> &'static str {
    FIELDS.iter().find(|f| f.0 == field).map_or("", |f| f.1)
}
fn is_direct(field: &str) -> bool {
    DIRECT.contains(&field)
}
fn show(field: &str, value: &Value) -> Res<String> {
    Ok(match (field, value) {
        (_, Value::Null) => String::new(),
        ("nsfw", v) => if v.truthy() { "Limitless (NSFW)" } else { "Limited (SFW)" }.into(),
        ("greetings", v) => to_list(v).join("\n\n――― next message ―――\n\n"),
        ("lorebooks", v) => {
            let known = store::list_lorebooks()?;
            let names: Vec<String> = to_list(v).into_iter().map(|id| known.iter().find(|l| l["janitorId"] == id.as_str()).map_or(id, |l| l["name"].text())).collect();
            if names.is_empty() { "none".into() } else { names.join(", ") }
        }
        (_, Value::Array(_)) => to_list(value).join(", "),
        (_, Value::Bool(on)) => if *on { "yes" } else { "no" }.into(),
        _ => value.text(),
    })
}
/// Un retour à la ligne Windows, une espace finale ou l'ordre des tags ne sont pas des changements.
fn equal(field: &str, a: &Value, b: &Value) -> bool {
    let clean = |t: &str| t.replace("\r\n", "\n").trim_end().to_owned();
    match (a, b) {
        (Value::String(a), Value::String(b)) => clean(a) == clean(b),
        (Value::Array(_), Value::Array(_)) => {
            let tidy = |v: &Value| {
                let mut list = to_list(v);
                if matches!(field, "tags" | "customTags" | "lorebooks") {
                    list.iter_mut().for_each(|t| *t = t.to_lowercase());
                    list.sort();
                } else {
                    list.iter_mut().for_each(|t| *t = clean(t));
                }
                list
            };
            tidy(a) == tidy(b)
        }
        _ => a == b,
    }
}
fn done(message: impl Into<String>) -> Res<Value> {
    Ok(json!({ "message": message.into(), "openUrl": null }))
}
fn diff(field: &str, label: impl Into<String>, before: Option<&str>, after: impl Into<String>) -> Value {
    json!({ "field": field, "label": label.into(), "before": before, "after": after.into() })
}

// ───────────── Jetons ─────────────
type Send = Pin<Box<dyn Future<Output = Res<Value>> + std::marker::Send>>;
const LIFE: i64 = 600_000;
static WAITING: LazyLock<Mutex<HashMap<String, (i64, Send)>>> = LazyLock::new(Mutex::default);

fn hold(title: impl Into<String>, target: impl Into<String>, notes: Vec<String>, diffs: Vec<Value>, send: impl Future<Output = Res<Value>> + std::marker::Send + 'static) -> Value {
    let token = new_id();
    let mut waiting = WAITING.lock();
    waiting.retain(|_, w| w.0 >= now_ms());
    waiting.insert(token.clone(), (now_ms() + LIFE, Box::pin(send)));
    json!({ "token": token, "title": title.into(), "target": target.into(), "diffs": diffs, "notes": notes })
}
pub fn cancel(token: &str) {
    WAITING.lock().remove(token);
}
pub async fn commit(token: &str) -> Res<Value> {
    let entry = WAITING.lock().remove(token);
    match entry {
        Some((expires, send)) if expires >= now_ms() => send.await,
        _ => fail("This confirmation expired. Start again."),
    }
}

// ───────────── Images choisies sur le disque ─────────────
// Seuls les fichiers passés par la fenêtre de choix peuvent partir : l'interface ne donne jamais un chemin.
type Picks = HashMap<String, (i64, Vec<PathBuf>)>;
static PICKS: LazyLock<Mutex<Picks>> = LazyLock::new(Mutex::default);
const MAX_UPLOAD: u64 = 20 * 1024 * 1024;
fn file_name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}
/// Le dossier « perso » ne quitte jamais l'ordinateur.
fn may_leave(paths: &[PathBuf]) -> Res<()> {
    if paths.iter().any(|p| p.components().any(|c| c.as_os_str().eq_ignore_ascii_case("perso"))) {
        return fail("Images from a “perso” folder are private: they are never uploaded.");
    }
    for path in paths {
        if std::fs::metadata(path)?.len() > MAX_UPLOAD {
            return fail(format!("{} is over 20 MB.", file_name(path)));
        }
    }
    Ok(())
}
/// Image choisie pour partir tout de suite.
pub async fn read_pick(path: PathBuf) -> Res<Upload> {
    may_leave(std::slice::from_ref(&path))?;
    let name = file_name(&path);
    Ok(Upload { mime: mime_of(&name), bytes: tokio::fs::read(path).await?, name })
}
pub fn remember_pick(paths: Vec<PathBuf>) -> Res<Value> {
    if paths.is_empty() {
        return Ok(Value::Null);
    }
    may_leave(&paths)?;
    let id = new_id();
    let names: Vec<String> = paths.iter().map(|p| file_name(p)).collect();
    let mut picks = PICKS.lock();
    picks.retain(|_, p| p.0 >= now_ms());
    picks.insert(id.clone(), (now_ms() + LIFE, paths));
    Ok(json!({ "pickId": id, "names": names }))
}

/// Lance une étape distante et l'inscrit au Journal, réussie ou non.
async fn logged<T>(bot: Option<&Value>, action: &str, field: &str, before: Option<&str>, after: &str, run: impl Future<Output = Res<T>>) -> Res<T> {
    let result = run.await;
    let detail = result.as_ref().map_or_else(|e| e.message.clone(), |_| "Accepted by Janitor".into());
    store::add_log(json!({
        "botId": bot.map(|b| &b["id"]), "botTitle": bot.map_or("", |b| b["title"].str()), "action": action, "field": field, "before": before, "after": after, "ok": result.is_ok(), "detail": detail
    }))?;
    changed(&["log"]);
    result
}

// ───────────── Dossier et images d'un bot ─────────────
/// Images qui ne vont pas dans la bio : elles ne partent pas dans la Media Library.
fn goes_in_bio(image: &Value) -> bool {
    !matches!(image["slot"].str(), "design" | "avatar" | "avatar_white")
}
fn read_image(bot: &Value, image: &Value) -> Res<Upload> {
    if image["isPrivate"].is_true() || image["slot"] == "perso" || image["botId"] != bot["id"] {
        return fail("An image from the perso folder can’t be uploaded.");
    }
    let name = image["file"].text();
    Ok(Upload { mime: mime_of(&name), bytes: std::fs::read(store::image_path(bot["folder"].str(), image))?, name })
}
fn same_name(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}
fn known_folder(name: &str) -> Res<Option<String>> {
    Ok(store::list_media_folders()?.iter().find(|f| f["janitorId"] != MEDIA_ROOT && same_name(f["name"].str(), name)).map(|f| f["janitorId"].text()))
}
fn own_folder(bot: &Value) -> String {
    ["mediaFolder", "chatName", "title"].iter().map(|k| bot[*k].str().trim()).find(|t| !t.is_empty()).unwrap_or("Bot").to_owned()
}
/// Relie le bot au dossier de ce nom, créé s'il n'existe pas.
async fn ensure_folder(bot_id: &str, name: &str) -> Res<()> {
    let bot = store::get_bot(bot_id)?;
    if bot["mediaFolderId"].truthy() {
        return Ok(());
    }
    let id = match known_folder(name)? {
        Some(id) => id,
        None => logged(Some(&bot), "Create a folder", "Folder", None, name, create_folder(name, None)).await?,
    };
    store::update_bot(bot_id, json!({ "mediaFolder": name, "mediaFolderId": id }))?;
    store::tick(bot_id, &["folder"])?;
    changed(&["bots"]);
    Ok(())
}
/// Envoie ces images du bot, une à une ; jamais une image perso. Rend le nombre envoyé.
async fn upload_images(bot_id: &str, ids: &[String]) -> Res<usize> {
    let bot = store::get_bot(bot_id)?;
    let folder = bot["mediaFolderId"].text();
    let mut sent = 0;
    let mut result = Ok(());
    for id in ids {
        let one = async {
            let image = store::get_image(id)?;
            let file = read_image(&bot, &image)?;
            let made = logged(Some(&bot), "Upload an image", "Image", None, image["file"].str(), upload_file(file, &folder)).await?;
            store::update_image(id, &json!({ "mediaUrl": made["url"] }))
        };
        result = one.await;
        if result.is_err() {
            break;
        }
        changed(&["images"]);
        sent += 1;
    }
    if sent > 0 {
        refresh(vec![folder]);
    }
    if let Err(e) = result {
        return Err(if e.code == "BLOCKED" { e } else { app(format!("{sent} of {} image(s) uploaded, then stopped. {}", ids.len(), e.message)) });
    }
    store::tick(bot_id, &["uploaded", "urls"])?;
    // Les images envoyées ont une adresse : la bio la garde, à la place de leur numéro.
    let bio = store::get_bot(bot_id)?["bio"].clone();
    if let Some(html) = bio["manualHtml"].as_str() {
        let sent: Vec<Value> = store::list_images(bot_id)?.into_iter().filter(|i| i["mediaUrl"].truthy()).collect();
        let next = sent.iter().filter(|i| !i["isPrivate"].is_true()).fold(html.to_owned(), |html, i| html.replace(&image_ref(i), &escape_html(i["mediaUrl"].str())));
        if next != html {
            store::update_bot(bot_id, json!({ "bio": merge(bio.clone(), json!({ "manualHtml": next })) }))?;
        }
    }
    changed(&["bots"]);
    Ok(sent)
}

/// Lorebooks reliés au bot selon la dernière lecture de Janitor.
fn linked_lorebooks(bot: &Value) -> Res<Vec<String>> {
    let Some(id) = bot["janitorId"].opt_text() else { return Ok(vec![]) };
    Ok(store::list_lorebooks()?.iter().filter(|l| l["janitorId"].truthy() && to_list(&l["characters"]).contains(&id)).map(|l| l["janitorId"].text()).collect())
}
fn local_values(bot: &Value) -> Res<Value> {
    let id = bot["id"].str();
    let mut out = json!({});
    for key in ["title", "chatName", "tags", "customTags", "nsfw", "scenario", "exampleDialogs", "visibility", "showDefinition", "allowProxy", "music"] {
        out[key] = bot[key].clone();
    }
    out["bio"] = json!(final_bio(id)?);
    // Une personality importée et jamais retouchée repart telle quelle.
    let raw = &bot["personalityRaw"];
    out["personality"] = if !raw.is_null() && raw == &bot["remote"]["personality"] { raw.clone() } else { json!(compose_personality(bot)) };
    out["greetings"] = store::list_messages(id)?.iter().map(|m| m["content"].clone()).filter(|m| !m.str().trim().is_empty()).collect();
    if !bot["lorebooks"].is_null() {
        out["lorebooks"] = bot["lorebooks"].clone();
    }
    Ok(out)
}

/// Bloque l'envoi pour un champ que Janitor exige, un âge sous 18 ans ou une image perso. Le style ne bloque jamais.
fn check(fields: &[String], v: &Value) -> Res<()> {
    let refuse = |label: &str, message: &str| Err(AppError::new(format!("{label}: {message}"), "LINT"));
    for field in fields {
        let (field, label) = (field.as_str(), label(field));
        let text = v[field].str();
        match field {
            "bio" if uses_perso(text) => return refuse(label, "an image from the perso folder is used."),
            "greetings" => {
                let list = to_list(&v["greetings"]);
                if list.is_empty() {
                    return refuse(label, "write at least one.");
                }
                for (i, message) in list.iter().enumerate() {
                    if let Some(issue) = lint_ages(message).first() {
                        return refuse(&if list.len() > 1 { format!("Initial message {}", i + 1) } else { "Initial message".into() }, issue);
                    }
                }
            }
            "personality" | "scenario" | "exampleDialogs" | "title" => {
                if let Some(issue) = lint_ages(text).first() {
                    return refuse(label, issue);
                }
                if text.trim().is_empty() && matches!(field, "title" | "personality") {
                    return refuse(label, "this field is required.");
                }
            }
            _ => {}
        }
    }
    let custom = to_list(&v["customTags"]);
    let extra = usize::from(v["music"].truthy() && !custom.iter().any(|t| t == MUSIC_TAG));
    if fields.iter().any(|f| matches!(f.as_str(), "tags" | "customTags" | "music")) && to_list(&v["tags"]).len() + custom.len() + extra > MAX_TAGS {
        return refuse("Tags", &if extra > 0 { format!("maximum {MAX_TAGS}, and Janitor counts one for the music.") } else { format!("maximum {MAX_TAGS}.") });
    }
    Ok(())
}

/// Avatar à envoyer : celui que j'ai choisi, ou celui que montre la carte si le bot n'en a pas encore.
fn pending_avatar(bot: &Value) -> Res<Option<Value>> {
    let avatars: Vec<Value> = store::list_images(bot["id"].str())?.into_iter().filter(|i| i["slot"] == "avatar" && !i["isPrivate"].is_true() && i["qcStatus"] != "rejected").collect();
    let chosen = avatars.iter().find(|i| i["chosen"].is_true());
    if bot["janitorId"].truthy() {
        return Ok(chosen.filter(|i| !i["mediaUrl"].truthy()).cloned());
    }
    Ok(chosen.or_else(|| avatars.iter().find(|i| i["qcStatus"] == "ok")).or(avatars.first()).cloned())
}

fn unique<T: PartialEq>(list: Vec<T>) -> Vec<T> {
    list.into_iter().fold(Vec::new(), |mut out, x| {
        if !out.contains(&x) {
            out.push(x);
        }
        out
    })
}
/// Formulaire de Janitor : la fiche en ligne, avec par-dessus les seuls champs que je change.
fn build_draft(raw: &Value, fields: &[String], v: &Value, avatar: &str, official: &[Value]) -> Value {
    let has = |field: &str| raw.is_null() || fields.iter().any(|f| f == field);
    let text = |field: &str, key: &str| if has(field) { v[field].text() } else { raw[key].text() };
    let mut ids: Vec<i64> = raw["tags"].items().iter().filter_map(|t| t["id"].num()).map(|n| n as i64).collect();
    let mut custom: Vec<String> = to_list(&raw["custom_tags"]).into_iter().filter(|t| !t.is_empty()).collect();
    if has("tags") {
        // Un tag que Janitor ne connaît pas part comme tag personnalisé.
        let id_of = |name: &str| official.iter().find(|t| t["name"].str().to_lowercase() == name.to_lowercase()).and_then(|t| t["id"].as_i64());
        let tags = to_list(&v["tags"]);
        ids = tags.iter().filter_map(|t| id_of(t)).collect();
        if has("customTags") {
            custom = to_list(&v["customTags"]);
        }
        custom.extend(tags.into_iter().filter(|t| id_of(t).is_none()));
    } else if has("customTags") {
        custom = to_list(&v["customTags"]);
    }
    let greetings = if has("greetings") {
        to_list(&v["greetings"])
    } else {
        let online: Vec<String> = to_list(&raw["first_messages"]).into_iter().filter(|m| !m.trim().is_empty()).collect();
        if online.is_empty() { vec![raw["first_message"].text()] } else { online }
    };
    let track = text("music", "soundcloud_track_id");
    if !track.is_empty() && !custom.iter().any(|t| t == MUSIC_TAG) {
        custom.push(MUSIC_TAG.into());
    }
    if has("music") && track.is_empty() {
        custom.retain(|t| t != MUSIC_TAG);
    }
    let mut draft = json!({
        "avatar": if avatar.is_empty() { raw["avatar"].text() } else { avatar.to_owned() }, "chat_name": text("chatName", "chat_name"), "custom_tags": unique(custom), "description": text("bio", "description"),
        "example_dialogs": text("exampleDialogs", "example_dialogs"), "first_message": greetings.first().cloned().unwrap_or_default(), "first_messages": if greetings.is_empty() { vec![String::new()] } else { greetings },
        "is_nsfw": if has("nsfw") { v["nsfw"].as_bool().unwrap_or(true) } else { raw["is_nsfw"] != false }, "name": text("title", "name"), "personality": text("personality", "personality"),
        "scenario": text("scenario", "scenario"), "scheduled_publish_at": null, "silent_publish": null, "tag_ids": unique(ids)
    });
    if !track.is_empty() {
        draft["soundcloud_track_id"] = json!(track);
    }
    draft
}

#[derive(PartialEq, Clone, Copy)]
enum Kind {
    /// Quelques champs : tous doivent passer les règles.
    Fields,
    /// Envoi groupé : seules les valeurs qui changent doivent passer les règles.
    Grouped,
    /// Version déjà en ligne avant l'app : elle revient telle quelle, même hors de mes règles.
    Restoring,
}
struct Plan {
    title: String,
    values: Value,
    different: Vec<String>,
    content: Vec<String>,
    needs_form: bool,
    images: Vec<String>,
    folder: String,
    avatar: Option<String>,
    before: Value,
    raw: Value,
    diffs: Vec<Value>,
}
impl Plan {
    fn changes(&self, field: &str) -> bool {
        self.different.iter().any(|f| f == field)
    }
}

/// Tout envoi d'une fiche, création comprise. Un clic, puis : dossier et images, avatar,
/// formulaire de Janitor déjà rempli (c'est moi qui clique Create / Update), réglages, visibilité.
async fn prepare_save(bot: Value, title: &str, fields: Vec<String>, values: Value, kind: Kind) -> Res<Value> {
    let bot_id = bot["id"].text();
    let restoring = kind == Kind::Restoring;
    if kind == Kind::Fields {
        check(&fields, &values)?;
    }
    let live: Option<Remote> = match bot["janitorId"].opt_text() {
        Some(id) => Some(read_remote(&id).await?),
        None => None,
    };
    let creating = live.is_none();
    let raw = live.as_ref().map_or(Value::Null, |l| l.raw.clone());
    let before = match live {
        Some(l) => merge(l.values, json!({ "lorebooks": linked_lorebooks(&bot)? })),
        None => json!({}),
    };
    let mut different: Vec<String> = fields.iter().filter(|f| {
        let (field, value) = (f.as_str(), &values[f.as_str()]);
        if value.is_null() {
            false
        } else if creating {
            if field == "lorebooks" { !value.items().is_empty() } else { !is_direct(field) || value == true || value == "public" }
        } else if before[field].is_null() {
            !is_direct(field)
        } else {
            !equal(field, &before[field], value)
        }
    }).cloned().collect();

    // La bio a besoin des adresses de ses images : celles qu'elle cite partent d'abord, ou toutes les acceptées pour une ancienne bio en blocs.
    let all_images = store::list_images(&bot_id)?;
    let html = bot["bio"]["manualHtml"].as_str();
    let wanted = |i: &Value| html.map_or_else(|| i["qcStatus"] == "ok" && goes_in_bio(i), |html| html.contains(&image_ref(i)));
    let images: Vec<&Value> = if !restoring && fields.iter().any(|f| f == "bio") {
        all_images.iter().filter(|i| !i["isPrivate"].is_true() && i["slot"] != "perso" && !i["mediaUrl"].truthy() && wanted(i)).collect()
    } else {
        vec![]
    };
    if !images.is_empty() && !different.iter().any(|f| f == "bio") {
        different.push("bio".into());
    }
    let avatar = if kind == Kind::Grouped { pending_avatar(&bot)? } else { None };
    if different.is_empty() && avatar.is_none() {
        return Err(AppError::new("Nothing to send: Janitor already has these values.", "NOTHING"));
    }
    if !restoring {
        let now: Vec<String> = different.iter().filter(|f| *f != "bio" || images.is_empty()).cloned().collect();
        check(&now, &values)?;
    }

    let content: Vec<String> = different.iter().filter(|f| !is_direct(f)).cloned().collect();
    let has_bio = content.iter().any(|f| f == "bio");
    let needs_form = creating || !content.is_empty() || avatar.is_some();
    if needs_form && raw["edit_lock"]["fully_locked"].truthy() {
        return fail("Janitor has locked this bot: its page can’t be edited right now.");
    }
    if has_bio && raw["edit_lock"]["description_locked"].truthy() {
        return fail("Janitor has locked this bot’s bio: it can’t be edited right now.");
    }
    let folder = own_folder(&bot);

    let mut diffs: Vec<Value> = Vec::new();
    if !images.is_empty() {
        if !bot["mediaFolderId"].truthy() && known_folder(&folder)?.is_none() {
            diffs.push(diff("folder", "New Media Library folder", None, &folder));
        }
        diffs.push(diff("images", format!("{} image(s) to upload", images.len()), None, images.iter().map(|i| i["file"].str()).collect::<Vec<_>>().join("\n")));
    }
    if let Some(avatar) = &avatar {
        diffs.push(diff("avatar", "Avatar", bot["avatarUrl"].truthy().then_some("Current avatar"), avatar["file"].text()));
    }
    for f in &different {
        let after = if f == "bio" && !images.is_empty() { "With the uploaded images".into() } else { show(f, &values[f.as_str()])? };
        if creating && after.is_empty() {
            continue;
        }
        let old = if before[f.as_str()].is_null() { None } else { Some(show(f, &before[f.as_str()])?) };
        diffs.push(diff(f, label(f), old.as_deref(), after));
    }
    let mut notes: Vec<String> = Vec::new();
    if needs_form {
        let button = button(creating);
        notes.push(format!("A small Janitor window opens when everything is filled in. Press Enter or click “{button}” there: Janitor checks that you’re human, and the app can’t do that for you. It finishes the rest."));
    }
    if creating && avatar.is_none() {
        notes.push("No avatar yet: Janitor requires one. Add it here first, or on its page.".into());
    }
    if creating && !different.iter().any(|f| f == "visibility") {
        notes.push("The bot will be private.".into());
    }
    if !restoring && has_bio {
        // Les images qui partent avec cet envoi auront leur adresse.
        let ready: Vec<Value> = all_images.iter().map(|i| if images.iter().any(|x| x["id"] == i["id"]) { merge(i.clone(), json!({ "mediaUrl": "https://janitorai.com/" })) } else { i.clone() }).collect();
        let missing = missing_images(&bot["bio"], &Context { messages: &store::list_messages(&bot_id)?, images: &ready, links: &Value::Null });
        if !missing.is_empty() {
            notes.push(format!("Left out of the bio, no URL: {}.", missing.join(", ")));
        }
    }
    let uploading = !images.is_empty();
    let plan = Plan {
        title: title.into(), values, different, content, needs_form, images: images.iter().map(|i| i["id"].text()).collect(), folder, avatar: avatar.map(|a| a["id"].text()), before, raw, diffs: diffs.clone()
    };
    Ok(hold(title, bot["title"].text(), notes, diffs, async move {
        if !needs_form {
            run_save(&bot_id, plan).await?;
            return done("Saved on Janitor.");
        }
        // Le clic peut prendre du temps : la suite se fait en arrière-plan, avec une notification à la fin.
        tauri::async_runtime::spawn(async move {
            let saved = run_save(&bot_id, plan).await;
            emit("written", json!({ "botId": bot_id, "ok": saved.is_ok() }));
            if let Err(e) = saved {
                changed(&["bots", "images", "log"]);
                let stopped = e.code == "STOPPED";
                notify(if stopped { "warning" } else { "error" }, format!("{} {}", if stopped { "Not saved on Janitor." } else { "Saving on Janitor stopped:" }, e.message));
            }
        });
        done(if uploading { "Uploading the images, then filling in Janitor’s form…" } else { "Filling in Janitor’s form…" })
    }))
}
fn button(creating: bool) -> &'static str {
    if creating { "Create Character" } else { "Update Character" }
}

async fn run_save(bot_id: &str, plan: Plan) -> Res<()> {
    let title = plan.title.as_str();
    let mut values = plan.values.clone();
    if !plan.images.is_empty() {
        ensure_folder(bot_id, &plan.folder).await?;
        upload_images(bot_id, &plan.images).await?;
        values["bio"] = json!(final_bio(bot_id)?);
        check(&["bio".into()], &values)?;
    }
    let mut janitor_id = store::get_bot(bot_id)?["janitorId"].opt_text();
    let creating = janitor_id.is_none();
    let known: Map<String, Value> = plan.different.iter().filter(|f| !plan.before[f.as_str()].is_null()).map(|f| (f.clone(), plan.before[f.as_str()].clone())).collect();
    if !known.is_empty() {
        let names: Vec<&str> = plan.different.iter().map(|f| label(f)).collect();
        store::save_version(bot_id, "remote", &format!("Before: {}", names.join(", ")), &Value::Object(known))?;
    }

    if plan.needs_form {
        let mut avatar = String::new();
        if let Some(id) = &plan.avatar {
            let (bot, image) = (store::get_bot(bot_id)?, store::get_image(id)?);
            let file = read_image(&bot, &image)?;
            let (name, url) = logged(Some(&bot), "Upload the avatar", "Avatar", None, image["file"].str(), upload_avatar(file)).await?;
            avatar = name;
            store::update_image(id, &json!({ "mediaUrl": url, "chosen": true }))?;
            changed(&["images"]);
        }
        let official = if plan.changes("tags") { official_tags().await? } else { vec![] };
        let draft = build_draft(&plan.raw, &plan.content, &values, &avatar, &official);
        let form = open_form(janitor_id.as_deref(), &draft).await?;
        let button = button(creating);
        if !form.ready {
            notify("warning", "Janitor’s form didn’t show up. Sign in or finish its check in the Janitor window, then save again.");
        } else if form.missing.is_empty() {
            notify("info", format!("Everything is filled in. Press Enter or click “{button}” in the Janitor window."));
        } else {
            notify("info", format!("Everything is filled in, except: {}. Add that on the page. Click “{button}” in the Janitor window.", form.missing.join(", ")));
        }
        let mut saved = wait_for_save(janitor_id.as_deref()).await;
        if creating {
            saved = match saved {
                Ok(uuid) => link_created(bot_id, uuid).await.map(Some),
                stopped => stopped,
            };
        }
        let detail = saved.as_ref().map_or_else(|e| e.message.clone(), |_| format!("Saved from Janitor’s own page, {button} clicked by you"));
        let bot = store::get_bot(bot_id)?;
        for d in plan.diffs.iter().filter(|d| plan.content.iter().any(|f| d["field"] == f.as_str())) {
            let after = if d["field"] == "bio" { &values["bio"] } else { &d["after"] };
            store::add_log(json!({ "botId": bot_id, "botTitle": bot["title"], "action": title, "field": d["label"], "before": d["before"], "after": after, "ok": saved.is_ok(), "detail": detail }))?;
        }
        changed(&["log"]);
        janitor_id = saved?;
    }
    let id = janitor_id.ok_or_else(|| app("This bot has no Janitor UUID yet."))?;
    let on = |field: &str| values[field].truthy();
    let bot = store::get_bot(bot_id)?;

    if plan.changes("allowProxy") || plan.changes("showDefinition") {
        let mut patch = json!({});
        if plan.changes("allowProxy") || on("showDefinition") {
            patch["allow_proxy"] = json!(on("allowProxy"));
        }
        if plan.changes("showDefinition") {
            patch["showdefinition"] = json!(on("showDefinition"));
        }
        let word = |field: &str| if on(field) { "on" } else { "off" };
        let after = format!("Proxy: {}, show definition: {}", word("allowProxy"), word("showDefinition"));
        logged(Some(&bot), title, "Settings", None, &after, set_bot_settings(&id, patch)).await?;
    }
    let public = values["visibility"] == "public";
    if plan.changes("visibility") {
        logged(Some(&bot), title, label("visibility"), plan.before["visibility"].as_str(), values["visibility"].str(), set_public(&id, public)).await?;
    }
    if plan.changes("lorebooks") {
        let (had, want) = (to_list(&plan.before["lorebooks"]), to_list(&values["lorebooks"]));
        let links = async {
            for l in want.iter().filter(|x| !had.contains(x)) {
                link_script(l, &id, true).await?;
            }
            for l in had.iter().filter(|x| !want.contains(x)) {
                link_script(l, &id, false).await?;
            }
            Ok(())
        };
        logged(Some(&bot), title, label("lorebooks"), Some(&show("lorebooks", &json!(had))?), &show("lorebooks", &json!(want))?, links).await?;
        let _ = sync_lorebooks().await;
        store::update_bot(bot_id, json!({ "lorebooks": null }))?;
    }

    // Ce que Janitor a vraiment gardé : relu une fois, sans bloquer si la lecture échoue.
    let live = read_remote(&id).await.ok();
    let now = store::get_bot(bot_id)?;
    let has_bio = plan.content.iter().any(|f| f == "bio");
    let is_public = if plan.changes("visibility") { public } else { now["visibility"] == "public" };
    let mut remote = now["remote"].object();
    for f in plan.different.iter().filter(|f| *f != "lorebooks") {
        remote.insert(f.clone(), values[f.as_str()].clone());
    }
    let mut patch = json!({ "checklist": merge(now["checklist"].clone(), json!({ "created": true, "uuid": true, "public": is_public })) });
    if has_bio {
        patch["bioImageCount"] = json!(count_images(values["bio"].str()));
        patch["checklist"]["bio"] = json!(true);
    }
    if plan.changes("visibility") {
        patch["visibility"] = values["visibility"].clone();
    }
    if is_public {
        patch["status"] = json!("publie");
        patch["publishedAt"] = if now["publishedAt"].truthy() { now["publishedAt"].clone() } else { json!(now_iso()) };
    }
    patch["remote"] = Value::Object(remote);
    if let Some(live) = live {
        patch["remote"] = merge(patch["remote"].take(), live.values);
        if live.tokens.truthy() {
            patch["remoteTokens"] = live.tokens;
        }
    }
    store::update_bot(bot_id, patch)?;
    changed(&["bots", "images", "log", "versions"]);
    if plan.needs_form {
        let verb = if is_public && plan.changes("visibility") { "published" } else { "saved" };
        notify("success", format!("“{}” is {verb} on Janitor.", now["title"].str()));
    }
    Ok(())
}

/// Relie le bot que Janitor vient de créer : par l'adresse de sa page, sinon par son titre dans My Characters.
async fn link_created(bot_id: &str, uuid: Option<String>) -> Res<String> {
    if let Some(uuid) = uuid && store::find_by_janitor_id(&uuid)?.is_none() {
        let same = read_remote(&uuid).await.is_ok_and(|live| store::get_bot(bot_id).is_ok_and(|b| equal("title", &live.values["title"], &b["title"])));
        if same {
            store::update_bot(bot_id, json!({ "janitorId": uuid }))?;
            changed(&["bots"]);
            return Ok(uuid);
        }
    }
    sync_bots().await?;
    store::get_bot(bot_id)?["janitorId"].opt_text().ok_or_else(|| app("The bot was created, but the app didn’t find it in My Characters. Paste its UUID in Tools > Planning and link, then save again."))
}

// ───────────── Media Library ─────────────
fn folder_name(id: &str) -> Res<String> {
    let found = if id == MEDIA_ROOT { None } else { store::list_media_folders()?.iter().find(|f| f["janitorId"] == id).map(|f| f["name"].text()) };
    Ok(found.unwrap_or_else(|| "Media Library".into()))
}
fn refresh(ids: Vec<String>) {
    tauri::async_runtime::spawn(async move {
        for id in unique(ids) {
            if refresh_folder(&id).await.is_err() {
                break;
            }
        }
    });
}
struct Placed {
    folder: String,
    id: String,
    name: String,
    url: String,
}
fn placed(id: &str) -> Res<Placed> {
    for f in store::list_media_folders()? {
        if let Some(file) = f["files"].items().iter().find(|x| x["id"] == id) {
            return Ok(Placed { folder: f["janitorId"].text(), id: id.into(), name: file["name"].text(), url: file["url"].text() });
        }
    }
    fail("This image isn’t in the Media Library any more.")
}
fn parent_of(id: &str) -> Res<String> {
    Ok(store::list_media_folders()?.iter().find(|f| f["janitorId"] == id).map(|f| f["parentId"].text()).unwrap_or_default())
}

pub async fn prepare(req: Value) -> Res<Value> {
    let bot = || {
        crate::team::may_publish(req["botId"].str())?;
        store::get_bot(req["botId"].str())
    };
    let all_fields = || FIELDS.iter().map(|f| f.0.to_owned()).collect::<Vec<_>>();
    match req["kind"].str() {
        "fields" => {
            let bot = bot()?;
            if !bot["janitorId"].truthy() {
                return fail("This bot isn’t on Janitor yet: use “Create on Janitor” first.");
            }
            let fields: Vec<String> = to_list(&req["fields"]).into_iter().filter(|f| !label(f).is_empty()).collect();
            let title = if fields == ["bio"] { "Save the bio on Janitor" } else { "Save on Janitor" };
            let values = local_values(&bot)?;
            prepare_save(bot, title, fields, values, Kind::Fields).await
        }
        "push" => {
            let bot = bot()?;
            let title = if bot["janitorId"].truthy() { "Save on Janitor" } else { "Create on Janitor" };
            let values = local_values(&bot)?;
            prepare_save(bot, title, all_fields().into_iter().filter(|f| f != "visibility").collect(), values, Kind::Grouped).await
        }
        "save" => {
            let bot = bot()?;
            let title = if bot["janitorId"].truthy() { "Save on Janitor" } else { "Publish on Janitor" };
            let values = local_values(&bot)?;
            prepare_save(bot, title, all_fields(), values, Kind::Grouped).await
        }
        "publish" => {
            let bot = bot()?;
            let values = merge(local_values(&bot)?, json!({ "visibility": "public" }));
            prepare_save(bot, "Publish on Janitor", all_fields(), values, Kind::Grouped).await
        }
        "restore" => {
            let version = store::get_version(req["versionId"].str())?;
            if version["origin"] != "remote" {
                return fail("This version is local: restore it in the editor.");
            }
            let values = version["snapshot"].clone();
            let fields = values.object().keys().filter(|k| !label(k).is_empty()).cloned().collect();
            prepare_save(store::get_bot(version["botId"].str())?, "Restore the previous version", fields, values, Kind::Restoring).await
        }
        "folder" => prepare_folder(&req),
        "upload" => {
            let bot = bot()?;
            let images = to_list(&req["imageIds"]).iter().map(|id| store::get_image(id)).collect::<Res<Vec<_>>>()?;
            if images.iter().any(|i| i["isPrivate"].is_true() || i["botId"] != bot["id"]) {
                return fail("An image from the perso folder can’t be uploaded.");
            }
            let ready: Vec<Value> = images.into_iter().filter(|i| i["qcStatus"] == "ok" && !i["mediaUrl"].truthy() && goes_in_bio(i)).collect();
            if ready.is_empty() {
                return fail("No image to upload: accept them in the quality check first, or they already have a URL.");
            }
            let (name, bot_id) = (own_folder(&bot), bot["id"].text());
            let ids: Vec<String> = ready.iter().map(|i| i["id"].text()).collect();
            let diffs = ready.iter().map(|i| diff(i["id"].str(), "Image", None, i["file"].str())).collect();
            Ok(hold("Upload the images", name.clone(), vec!["Janitor checks each image: count a few seconds per image. Perso images are left out.".into()], diffs, async move {
                ensure_folder(&bot_id, &name).await?;
                done(format!("{} image(s) uploaded.", upload_images(&bot_id, &ids).await?))
            }))
        }
        "files" => prepare_files(&req),
        "mediaRename" => {
            let name = req["name"].str().trim().to_owned();
            if name.is_empty() {
                return fail("Give it a name.");
            }
            let id = req["id"].text();
            let target = if req["target"] == "file" { "file" } else { "folder" };
            let (before, place) = if target == "file" { placed(&id).map(|p| (p.name, p.folder))? } else { (folder_name(&id)?, parent_of(&id)?) };
            if name == before {
                return fail("The name hasn’t changed.");
            }
            let diffs = vec![diff("name", "Name", Some(&before), &name)];
            Ok(hold("Rename", before.clone(), vec![], diffs, async move {
                logged(None, "Rename", if target == "file" { "Image" } else { "Folder" }, Some(&before), &name, rename_media(target, &id, &name)).await?;
                refresh(vec![place]);
                done("Renamed.")
            }))
        }
        "mediaMove" => {
            let to = req["folderId"].text();
            let files: Vec<Placed> = to_list(&req["fileIds"]).iter().map(|id| placed(id)).collect::<Res<Vec<_>>>()?.into_iter().filter(|f| f.folder != to).collect();
            if files.is_empty() {
                return fail("These images are already in this folder.");
            }
            let name = folder_name(&to)?;
            let mut diffs = Vec::new();
            for f in &files {
                diffs.push(diff(&f.id, if f.name.is_empty() { "Image" } else { &f.name }, Some(&folder_name(&f.folder)?), &name));
            }
            Ok(hold(format!("Move {} image(s)", files.len()), name.clone(), vec!["Their addresses don’t change: your bios keep working.".into()], diffs, async move {
                let moves = async {
                    for f in &files {
                        logged(None, "Move an image", &f.name, Some(&folder_name(&f.folder)?), &name, move_file(&f.id, &to)).await?;
                    }
                    Ok(())
                };
                let result: Res<()> = moves.await;
                let count = files.len();
                refresh([to].into_iter().chain(files.into_iter().map(|f| f.folder)).collect());
                result?;
                done(format!("{count} image(s) moved to {name}."))
            }))
        }
        "mediaDelete" => prepare_delete(&req),
        _ => fail("Unknown write."),
    }
}

fn prepare_folder(req: &Value) -> Res<Value> {
    let name = req["name"].str().trim().to_owned();
    if name.is_empty() {
        return fail("Give the folder a name.");
    }
    let parent = req["parentId"].text();
    let bot_id = req["botId"].opt_text();
    let twin = store::list_media_folders()?.iter().any(|f| f["janitorId"] != MEDIA_ROOT && f["parentId"].str() == parent && same_name(f["name"].str(), &name));
    if twin && bot_id.is_none() {
        return fail(format!("A folder named “{name}” already exists here."));
    }
    let diffs = vec![diff("folder", "Folder", None, &name)];
    Ok(hold(if twin { "Link the folder" } else { "Create the folder" }, folder_name(&parent)?, vec![], diffs, async move {
        if let Some(id) = &bot_id {
            store::update_bot(id, json!({ "mediaFolderId": null }))?;
            ensure_folder(id, &name).await?;
        } else {
            logged(None, "Create a folder", "Folder", None, &name, create_folder(&name, (!parent.is_empty()).then_some(parent.as_str()))).await?;
        }
        refresh(vec![parent]);
        done(if twin { format!("Linked to the folder “{name}”.") } else { format!("Folder “{name}” created.") })
    }))
}
fn prepare_files(req: &Value) -> Res<Value> {
    let (pick_id, folder) = (req["pickId"].text(), req["folderId"].text());
    let paths = PICKS.lock().get(&pick_id).filter(|p| p.0 >= now_ms()).map(|p| p.1.clone());
    let Some(paths) = paths else { return fail("This selection expired. Choose the images again.") };
    if folder != MEDIA_ROOT && !store::list_media_folders()?.iter().any(|f| f["janitorId"] == folder.as_str()) {
        return fail("This folder isn’t in the Media Library any more.");
    }
    let name = folder_name(&folder)?;
    let diffs = paths.iter().map(|p| diff(&p.to_string_lossy(), "Image", None, file_name(p))).collect();
    Ok(hold("Upload the images", name.clone(), vec!["Janitor checks each image: count a few seconds per image.".into()], diffs, async move {
        PICKS.lock().remove(&pick_id);
        let mut sent = 0;
        let mut refused: Vec<String> = Vec::new();
        let mut stopped = None;
        for path in &paths {
            let file = file_name(path);
            let upload = async { upload_file(Upload { mime: mime_of(&file), bytes: tokio::fs::read(path).await?, name: file.clone() }, &folder).await };
            match logged(None, "Upload an image", &name, None, &file, upload).await {
                Ok(_) => sent += 1,
                // Une image refusée n'empêche pas les suivantes ; un blocage ou une session expirée, si.
                Err(e) if e.code == "APP" => refused.push(e.message),
                Err(e) => {
                    stopped = Some(e);
                    break;
                }
            }
        }
        refresh(vec![folder]);
        if let Some(e) = stopped {
            return Err(e);
        }
        if !refused.is_empty() {
            return fail(format!("{sent} image(s) uploaded, {} not: {}", refused.len(), refused.join(" ")));
        }
        done(format!("{sent} image(s) uploaded to {name}."))
    }))
}
fn prepare_delete(req: &Value) -> Res<Value> {
    let files: Vec<Placed> = to_list(&req["fileIds"]).iter().map(|id| placed(id)).collect::<Res<_>>()?;
    let ids: Vec<String> = to_list(&req["folderIds"]).into_iter().filter(|id| id != MEDIA_ROOT).collect();
    if files.is_empty() && ids.is_empty() {
        return fail("Nothing to delete.");
    }
    let names: Vec<String> = ids.iter().map(|id| folder_name(id)).collect::<Res<_>>()?;
    let parents: Vec<String> = ids.iter().map(|id| parent_of(id)).collect::<Res<_>>()?;
    let used: usize = store::list_media_folders()?.iter().filter(|f| ids.iter().any(|id| f["janitorId"] == id.as_str())).map(|f| f["files"].items().len()).sum();
    let mut notes = vec!["This can’t be undone. Bios that show these images will lose them.".to_owned()];
    if used > 0 {
        notes.push(format!("{used} image(s) are in {}.", if ids.len() > 1 { "these folders" } else { "this folder" }));
    }
    let mut diffs: Vec<Value> = ids.iter().zip(&names).map(|(id, name)| diff(id, "Folder", Some(name), "")).collect();
    diffs.extend(files.iter().map(|f| diff(&f.id, "Image", Some(if f.name.is_empty() { &f.url } else { &f.name }), "")));
    Ok(hold("Delete from Janitor", "Media Library", notes, diffs, async move {
        let label = names.into_iter().chain(files.iter().map(|f| f.name.clone())).collect::<Vec<_>>().join(", ");
        let file_ids: Vec<String> = files.iter().map(|f| f.id.clone()).collect();
        let delete = async {
            let mut kept = 0;
            if !file_ids.is_empty() {
                kept += delete_media("file", &file_ids).await?;
            }
            if !ids.is_empty() {
                kept += delete_media("folder", &ids).await?;
            }
            Ok(kept)
        };
        let result = logged(None, "Delete from the Media Library", "Media Library", Some(&label), "", delete).await;
        refresh(files.into_iter().map(|f| f.folder).chain(parents).collect());
        match result? {
            0 => done("Deleted from Janitor."),
            kept => fail(format!("Janitor kept {kept} item(s): they may still be used by a bot.")),
        }
    }))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn small_differences_are_not_changes() {
        assert!(equal("bio", &json!("a\r\nb  \n"), &json!("a\nb")));
        assert!(equal("tags", &json!(["Angst", "female"]), &json!(["Female", "angst"])));
        assert!(!equal("greetings", &json!(["a", "b"]), &json!(["b", "a"])));
        assert!(!equal("nsfw", &json!(true), &json!(false)));
    }
    #[test]
    fn a_draft_only_changes_what_i_changed() {
        let raw = json!({ "name": "Old", "personality": "Kept", "tags": [{ "id": 3 }], "custom_tags": ["mine"], "first_message": "Hi", "is_nsfw": false, "avatar": "a.webp" });
        let draft = build_draft(&raw, &["title".into()], &json!({ "title": "New", "personality": "ignored" }), "", &[]);
        assert_eq!((&draft["name"], &draft["personality"], &draft["tag_ids"], &draft["custom_tags"]), (&json!("New"), &json!("Kept"), &json!([3]), &json!(["mine"])));
        assert_eq!((&draft["first_messages"], &draft["is_nsfw"], &draft["avatar"]), (&json!(["Hi"]), &json!(false), &json!("a.webp")));
        let values = json!({ "tags": ["Angst", "Weird"], "customTags": [], "music": "123" });
        let draft = build_draft(&raw, &["tags".into(), "customTags".into(), "music".into()], &values, "b.webp", &[json!({ "id": 9, "name": "angst" })]);
        assert_eq!((&draft["tag_ids"], &draft["custom_tags"], &draft["avatar"]), (&json!([9]), &json!(["Weird", MUSIC_TAG]), &json!("b.webp")));
    }
    #[test]
    fn only_ages_and_private_images_block() {
        let fields = |list: &[&str]| list.iter().map(|f| (*f).to_owned()).collect::<Vec<_>>();
        assert!(check(&fields(&["bio", "greetings"]), &json!({ "bio": "no top image", "greetings": ["She smiles."] })).is_ok());
        assert!(check(&fields(&["personality"]), &json!({ "personality": "She is 16 years old." })).is_err());
        assert!(check(&fields(&["title"]), &json!({ "title": " " })).is_err());
        let many: Vec<String> = (0..10).map(|i| format!("t{i}")).collect();
        assert!(check(&fields(&["tags"]), &json!({ "tags": many })).is_ok());
        assert!(check(&fields(&["tags"]), &json!({ "tags": many, "music": "1" })).is_err());
    }
}
