//! Lectures de mon compte, avec les adresses validées par l'analyse : bots, fiches, stats, Trending, tags, Media Library.
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use parking_lot::Mutex;
use serde_json::{Value, json};
use tauri::Url;

use super::auth;
use super::client::{Answer, Request, download_image, request};
use super::protocol::{media_files, media_folders, official_tags};
use crate::args;
use crate::core::{changed, data_dir, notify};
use crate::db::{self, all, run};
use crate::error::{AppError, Res, app, fail};
use crate::files::{cache_dir, hash};
use crate::re;
use crate::rules::SHARED;
use crate::rules::endpoints::{OPS, analytics_values, empty_endpoint, extract, fill_body, fill_url, janitor_image, label, read_path, tags_of};
use crate::rules::lint::count_images;
use crate::settings;
use crate::store;
use crate::util::{Js, heavy, is_janitor_url, is_match, js_slice, merge, new_id, now_iso, now_ms, opt_number, parse_date, replace_all, squash, to_list};

/// La racine de la Media Library.
pub const MEDIA_ROOT: &str = "";

// ───────────── Adresses validées ─────────────
pub fn list_endpoints() -> Res<Vec<Value>> {
    let stored: HashMap<String, Value> = all("SELECT op, config FROM endpoints", &[])?.iter().filter_map(|r| Some((r["op"].text(), serde_json::from_str(r["config"].str()).ok()?))).collect();
    Ok(OPS.iter().map(|op| {
        let mut config = merge(merge(empty_endpoint(op), stored.get(*op).cloned().unwrap_or_else(|| json!({}))), json!({ "op": op }));
        if config["url"].truthy() {
            config["fields"] = merge(merge(json!({}), SHARED["knownFields"][*op].clone()), config["fields"].clone());
        }
        config
    }).collect())
}
pub fn save_endpoint(config: &Value) -> Res<()> {
    let op = config["op"].str();
    if !OPS.contains(&op) {
        return fail("Unknown operation.");
    }
    if config["validated"].is_true() {
        if !is_janitor_url(config["url"].str()) {
            return fail("The address must start with https://janitorai.com.");
        }
        let missing: Vec<String> = SHARED["opSpecs"][op]["fields"].as_object().into_iter().flatten()
            .filter(|(key, label)| label.str().ends_with('*') && !config["fields"][key.as_str()].truthy()).map(|(_, l)| l.str().replace(" *", "")).collect();
        if !missing.is_empty() {
            return fail(format!("Fields to fill in before validating: {}.", missing.join(", ")));
        }
    }
    run("INSERT INTO endpoints (op, config, updated_at) VALUES (?,?,?) ON CONFLICT(op) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at", args![op, config.to_string(), now_iso()]).map(drop)
}
pub fn endpoint(op: &str) -> Option<Value> {
    list_endpoints().ok()?.into_iter().find(|e| e["op"] == op && e["validated"].is_true())
}
/// Une lecture pas encore reconnue lance l'analyse du compte elle-même : rien à régler à la main.
async fn need(op: &str) -> Res<Value> {
    if let Some(config) = endpoint(op) {
        return Ok(config);
    }
    super::setup::learn().await?;
    endpoint(op).ok_or_else(|| AppError::new(format!("Janitor didn’t show the app where to read “{}”. It looks again by itself every day.", label(op)), "ENDPOINT"))
}
pub async fn call_endpoint(config: &Value, params: &[(&str, &str)], label: &str) -> Res<Answer> {
    let range = params.iter().find(|(k, _)| *k == "range").map(|(_, v)| config["values"][*v].opt_text().unwrap_or_else(|| (*v).to_owned()));
    let params: Vec<(&str, &str)> = params.iter().map(|(k, v)| if *k == "range" { (*k, range.as_deref().unwrap_or(v)) } else { (*k, *v) }).collect();
    let method = match config["method"].str() {
        "GET" => "GET",
        "POST" => "POST",
        _ => return fail("This method isn’t a read."),
    };
    let url = fill_url(config["url"].str(), &params).map_err(app)?;
    let body = (config["body"].truthy() && method != "GET").then(|| fill_body(config["body"].str(), &params));
    request(Request { label: label.into(), method, url, body, first: false }).await
}
async fn read(op: &str, params: &[(&str, &str)], label: &str) -> Res<Vec<Value>> {
    let config = need(op).await?;
    let json = call_endpoint(&config, params, label).await?.json.ok_or_else(|| app(format!("“{label}”: the response isn’t JSON. Check the endpoint.")))?;
    let mut items = extract(&config, &json);
    if matches!(op, "myCharacters" | "trending" | "searchTag") {
        exact_counters(&config, &json, &mut items);
    }
    Ok(items)
}
/// Les cartes du site lisent stats.message et stats.chat : ces deux nombres passent avant tout champ au nom ressemblant.
fn exact_counters(config: &Value, json: &Value, items: &mut [Value]) {
    let known = extract(&json!({ "root": config["root"], "fields": { "chats": "stats.chat", "messageCount": "stats.message" } }), json);
    for (item, exact) in items.iter_mut().zip(known) {
        for key in ["chats", "messageCount"] {
            if exact[key].num().is_some() {
                item[key] = exact[key].clone();
            }
        }
    }
}

// ───────────── Avatars en cache ─────────────
pub fn cached_src(url: &str) -> Option<String> {
    let name = hash(url);
    cache_dir().join(&name).exists().then(|| format!("jcs://cache/{name}"))
}
pub async fn cache_image(url: &str) -> Res<()> {
    /// La même image n'est pas redemandée en boucle, même après un blocage.
    static FAILED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);
    if !is_janitor_url(url) || cached_src(url).is_some() || FAILED.lock().contains(url) {
        return Ok(());
    }
    match download_image(url, "Avatar").await {
        Ok(bytes) => {
            let path = cache_dir().join(hash(url));
            heavy(move || std::fs::create_dir_all(cache_dir()).and_then(|()| std::fs::write(path, bytes))).await?;
            Ok(())
        }
        Err(error) if error.code == "CANCELLED" => Err(error),
        Err(error) => {
            FAILED.lock().insert(url.to_owned());
            if error.code == "BLOCKED" { Err(error) } else { Ok(()) }
        }
    }
}

// ───────────── Profil et bots ─────────────
/// Identifiant de mon compte : il distingue mes bots de ceux des autres créateurs.
pub fn account_id() -> String {
    settings::flag("accountId").text()
}
pub async fn sync_profile() -> Res<()> {
    if endpoint("profile").is_none() {
        return Ok(());
    }
    let Some(item) = read("profile", &[], "My profile").await?.into_iter().next() else { return Ok(()) };
    if let Some(id) = item["id"].opt_text() {
        settings::set_flag("accountId", json!(id))?;
    }
    let avatar = janitor_image(&item["avatar"], false);
    if let Some(url) = &avatar {
        cache_image(url).await?;
    }
    auth::set_profile(json!({ "username": item["username"].text(), "avatarUrl": avatar.and_then(|u| cached_src(&u)) }))
}

/// Une valeur distante remplace la locale seulement si je ne l'ai pas modifiée depuis.
fn merge_remote(bot: &Value, remote: &Value) -> Value {
    let mut patch = json!({});
    for key in ["title", "tags", "customTags", "nsfw", "visibility"] {
        let Some(value) = remote.get(key) else { continue };
        let untouched = bot["remote"].get(key).map_or_else(|| bot["source"] == "import" || key == "visibility", |known| &bot[key] == known);
        if untouched {
            patch[key] = value.clone();
        }
    }
    patch["remote"] = merge(bot["remote"].clone(), remote.clone());
    patch
}

/// Retire les bots importés qui ne sont pas sur mon compte. Jamais un bot sur lequel il y a du travail local,
/// et toujours après une copie de la base.
fn remove_foreign(mine: &HashSet<String>) -> Res<usize> {
    let mut extra = Vec::new();
    for bot in store::list_bots()? {
        if bot["janitorId"].truthy() && !mine.contains(bot["janitorId"].str()) && !store::has_local_work(&bot)? {
            extra.push(bot);
        }
    }
    if extra.is_empty() {
        return Ok(0);
    }
    let dir = data_dir().join("cleanup");
    std::fs::create_dir_all(&dir)?;
    let copy = dir.join(format!("studio-before-cleanup-{}.db", now_iso().replace([':', '.'], "-")));
    db::copy_to(&copy)?;
    for bot in &extra {
        store::remove_bot(bot["id"].str())?;
    }
    let kept: Vec<String> = to_list(&settings::flag("definitionsRead")).into_iter().filter(|id| !extra.iter().any(|b| b["janitorId"] == id.as_str())).collect();
    settings::set_flag("definitionsRead", json!(kept))?;
    changed(&["bots", "stats"]);
    notify("info", format!("{} bot(s) that aren’t on your account were removed from My Characters. A copy of the database was kept first: {}", extra.len(), copy.display()));
    Ok(extra.len())
}

/// Un bot de la liste : créé ou mis à jour ici. Rend vrai s'il est nouveau.
fn take_bot(item: &Value, config: &Value, avatar: Option<&str>) -> Res<bool> {
    let (id, title, bio) = (item["id"].text(), item["title"].text(), item["bio"].text());
    let public = item["isPublic"].as_bool();
    // « Created » suit la date de création sur Janitor, pas le jour de l'import.
    let born = item["createdAt"].opt_text().or_else(|| item["publishedAt"].opt_text()).unwrap_or_default();
    let mut remote = json!({ "title": title });
    if config["fields"]["tags"].truthy() {
        remote["tags"] = json!(tags_of(&item["tags"]));
    }
    if config["fields"]["customTags"].truthy() {
        remote["customTags"] = json!(to_list(&item["customTags"]));
    }
    if item["nsfw"].is_boolean() {
        remote["nsfw"] = item["nsfw"].clone();
    }
    if let Some(on) = public {
        remote["visibility"] = json!(if on { "public" } else { "private" });
    }
    let public = public == Some(true);
    let mut numbers = json!({});
    if let Some(url) = avatar {
        numbers["avatarUrl"] = json!(url);
    }
    for (key, from) in [("chats", "chats"), ("messageCount", "messageCount"), ("remoteTokens", "tokens")] {
        if let Some(n) = item[from].num() {
            numbers[key] = opt_number(Some(n));
        }
    }
    if public {
        numbers["status"] = json!("publie");
        if let Some(at) = item["publishedAt"].opt_text() {
            numbers["publishedAt"] = json!(at);
        }
    }
    let mut bot = store::find_by_janitor_id(&id)?;
    if bot.is_none() {
        // Un projet local qui porte exactement ce titre vient d'être créé sur Janitor : on le relie.
        let twins: Vec<Value> = store::list_bots()?.into_iter().filter(|b| b["janitorId"].is_null() && b["source"] == "local" && b["title"].str().trim() == title.trim()).collect();
        if let [twin] = twins.as_slice() {
            store::update_bot(twin["id"].str(), json!({ "janitorId": id }))?;
            store::tick(twin["id"].str(), &["created", "uuid"])?;
            bot = Some(store::get_bot(twin["id"].str())?);
        }
    }
    // La bio d'un bot importé suit Janitor tant que je ne l'ai pas retouchée ici.
    let follows = bot.as_ref().is_none_or(|b| b["source"] == "import" && b["bio"]["manualHtml"].text() == b["remote"]["bio"].text());
    if !bio.is_empty() && follows {
        let base = bot.as_ref().map_or_else(|| SHARED["defaultBio"].clone(), |b| b["bio"].clone());
        numbers["bio"] = merge(base, json!({ "manualHtml": bio }));
        numbers["bioImageCount"] = json!(count_images(&bio));
    }
    let fields = remote.clone();
    if !bio.is_empty() {
        remote["bio"] = json!(bio);
    }
    if let Some(bot) = bot {
        let worked = store::has_local_work(&bot)?;
        let mut checklist = merge(bot["checklist"].clone(), json!({ "created": true, "uuid": true }));
        if public {
            checklist["public"] = json!(true);
        }
        store::update_bot(bot["id"].str(), merge(merge(merge_remote(&bot, &remote), numbers), json!({ "checklist": checklist })))?;
        // Une lecture n'est pas une modification : la date de mon dernier changement reste.
        let changed = item["updatedAt"].opt_text().filter(|_| !worked);
        store::set_dates(bot["id"].str(), &born, &changed.unwrap_or_else(|| bot["updatedAt"].text()))?;
        return Ok(false);
    }
    let own = json!({ "janitorId": id, "personalityRaw": "", "checklist": { "created": true, "uuid": true, "public": public } });
    let made = store::create_bot(if title.is_empty() { "Untitled" } else { &title }, "import", merge(merge(fields, numbers), own))?;
    store::update_bot(made["id"].str(), json!({ "remote": remote }))?;
    store::set_dates(made["id"].str(), &born, &item["updatedAt"].opt_text().unwrap_or_else(|| born.clone()))?;
    Ok(true)
}

pub async fn sync_bots() -> Res<Value> {
    let config = need("myCharacters").await?;
    // La liste publique a la même forme que la mienne : seule l'adresse « …/mine » est acceptée.
    if !Url::parse(config["url"].str()).is_ok_and(|u| is_match(re!(r"\/mine\b"), u.path())) {
        run("DELETE FROM endpoints WHERE op = 'myCharacters'", &[])?;
        return Err(AppError::new("The saved “My bots” address read Janitor’s public list, not yours. The app forgot it and will find the right one at the next sync.", "ENDPOINT"));
    }
    if account_id().is_empty() {
        sync_profile().await?;
    }
    let me = account_id();
    let paged = config["url"].str().contains("{page}");
    let (mut known, mut seen) = (HashSet::new(), HashSet::new());
    let (mut total, mut complete, mut created, mut updated) = (None, false, 0, 0);
    let mut avatars = Vec::new();
    for page in 1..=100 {
        let items = read("myCharacters", &[("page", &page.to_string())], &format!("My bots, page {page}")).await?;
        let news: Vec<&Value> = items.iter().filter(|i| i["id"].truthy() && known.insert(i["id"].text())).collect();
        total = items.first().and_then(|i| i["total"].num()).or(total);
        let count = news.len();
        // Un bot dont le créateur n'est pas moi n'entre jamais dans My Characters.
        for item in news.into_iter().filter(|i| me.is_empty() || !i["creatorId"].truthy() || i["creatorId"].text() == me) {
            seen.insert(item["id"].text());
            let avatar = janitor_image(&item["avatar"], true);
            if take_bot(item, &config, avatar.as_deref())? { created += 1 } else { updated += 1 }
            avatars.extend(avatar);
        }
        complete = !paged || total.map_or(count == 0, |t| known.len() as f64 >= t);
        if complete || count == 0 {
            break;
        }
    }
    // Ménage seulement si toute la liste a été lue et qu'elle contient au moins un de mes bots.
    let removed = if complete && !seen.is_empty() { remove_foreign(&seen)? } else { 0 };
    changed(&["bots"]);
    tauri::async_runtime::spawn(async move {
        for url in avatars {
            if cache_image(&url).await.is_err() {
                return;
            }
        }
        changed(&["bots"]);
    });
    Ok(json!({ "created": created, "updated": updated, "removed": removed }))
}

pub struct Remote {
    pub values: Value,
    pub tokens: Value,
    pub raw: Value,
}
/// Lit la fiche distante. Seuls les champs reconnus sont rendus dans values.
pub async fn read_remote(janitor_id: &str) -> Res<Remote> {
    let config = need("getCharacter").await?;
    let json = call_endpoint(&config, &[("id", janitor_id)], "Reading the bot").await?.json.unwrap_or(Value::Null);
    let item = extract(&config, &json).into_iter().next().ok_or_else(|| app("Janitor returned no definition for this bot."))?;
    let raw = if config["root"].truthy() { read_path(&json, config["root"].str(), &json).unwrap_or(Value::Null) } else { json };
    let mut values = json!({});
    for key in ["title", "chatName", "bio", "personality", "scenario", "exampleDialogs"] {
        if let Some(v) = item.get(key) {
            values[key] = json!(v.text());
        }
    }
    // Une adresse reconnue par une vieille version ne connaît pas ce champ : la réponse du site fait foi.
    let greetings = [&item["greetings"], &raw["first_messages"]].into_iter().map(|v| to_list(v).into_iter().filter(|m| !m.trim().is_empty()).collect::<Vec<_>>()).find(|l| !l.is_empty()).unwrap_or_default();
    if !greetings.is_empty() {
        values["greetings"] = json!(greetings);
    } else if let Some(first) = item.get("initialMessage") {
        values["greetings"] = json!(first.opt_text().into_iter().collect::<Vec<_>>());
    }
    if let Some(tags) = item.get("tags") {
        values["tags"] = json!(tags_of(tags));
    }
    if let Some(tags) = item.get("customTags") {
        values["customTags"] = json!(to_list(tags));
    }
    for key in ["nsfw", "showDefinition", "allowProxy"] {
        if item[key].is_boolean() {
            values[key] = item[key].clone();
        }
    }
    values["music"] = json!(raw["soundcloud_track_id"].text());
    if let Some(on) = item["visibility"].as_bool() {
        values["visibility"] = json!(if on { "public" } else { "private" });
    }
    Ok(Remote { values, tokens: opt_number(item["tokens"].num()), raw })
}
pub async fn import_definition(bot_id: &str) -> Res<()> {
    let bot = store::get_bot(bot_id)?;
    let Some(janitor_id) = bot["janitorId"].opt_text() else { return fail("This bot has no Janitor UUID yet.") };
    let remote = read_remote(&janitor_id).await?;
    // Rien à sauvegarder pour un bot importé qui n'a encore aucune définition.
    if bot["personalityRaw"].truthy() || bot["source"] != "import" {
        store::snapshot_local(bot_id, "Before importing from Janitor")?;
    }
    let mut patch = remote.values.object();
    patch.shift_remove("greetings");
    if let Some(personality) = patch.shift_remove("personality") {
        patch.insert("personalityRaw".into(), personality);
        patch.insert("sections".into(), SHARED["emptySections"].clone());
    }
    if let Some(bio) = patch.shift_remove("bio") {
        patch.insert("bioImageCount".into(), json!(count_images(bio.str())));
        patch.insert("bio".into(), merge(bot["bio"].clone(), json!({ "manualHtml": bio })));
    }
    if !remote.tokens.is_null() {
        patch.insert("remoteTokens".into(), remote.tokens);
    }
    patch.insert("remote".into(), merge(bot["remote"].clone(), remote.values.clone()));
    store::update_bot(bot_id, Value::Object(patch))?;
    let texts = to_list(&remote.values["greetings"]);
    if !texts.is_empty() {
        store::save_texts(bot_id, &texts, &store::list_messages(bot_id)?)?;
    }
    mark("definitionsRead", &janitor_id)?;
    mark("messagesRead", &janitor_id)?;
    changed(&["bots", "messages"]);
    Ok(())
}
fn mark(flag: &str, id: &str) -> Res<()> {
    let mut done = to_list(&settings::flag(flag));
    if !done.iter().any(|d| d == id) {
        done.push(id.to_owned());
        settings::set_flag(flag, json!(done))?;
    }
    Ok(())
}
/// Mes textes d'abord ; une case vide reçoit le message de Janitor à la même place.
fn fill_messages(mine: &[String], online: &[String]) -> Vec<String> {
    (0..mine.len().max(online.len())).filter_map(|i| [mine.get(i), online.get(i)].into_iter().flatten().find(|t| !t.trim().is_empty()).cloned()).collect()
}
/// Les premières versions ne lisaient que le premier message. Une lecture par bot, une seule fois, sans toucher à mes textes.
async fn sync_messages() -> Res<()> {
    let done = to_list(&settings::flag("messagesRead"));
    let mut changes = false;
    for bot in store::list_bots()? {
        let Some(janitor_id) = bot["janitorId"].as_str().filter(|id| bot["source"] == "import" && !done.iter().any(|d| d == id)) else { continue };
        let id = bot["id"].str();
        let here = store::list_messages(id)?;
        // Un seul message, ou des cases vides : l'ancienne version n'avait peut-être pas tout lu.
        if here.len() < 2 || here.iter().any(|m| !m["content"].truthy()) {
            let online = match read_remote(janitor_id).await {
                Err(e) if e.code != "HTTP" => return Err(e),
                Err(_) => continue,
                Ok(remote) => to_list(&remote.values["greetings"]),
            };
            // Relus après la réponse : j'ai pu écrire pendant ce temps.
            let before = store::list_messages(id)?;
            let mine: Vec<String> = before.iter().map(|m| m["content"].text()).collect();
            let next = fill_messages(&mine, &online);
            if online.len() > 1 && next != mine {
                store::save_texts(id, &next, &before)?;
                store::update_bot(id, json!({ "remote": merge(store::get_bot(id)?["remote"].clone(), json!({ "greetings": online })) }))?;
                changes = true;
            }
        }
        mark("messagesRead", janitor_id)?;
    }
    if changes {
        changed(&["bots", "messages"]);
    }
    Ok(())
}
/// Fiche complète des bots importés jamais lus. Une lecture par bot, une seule fois.
async fn sync_definitions() -> Res<()> {
    let done = to_list(&settings::flag("definitionsRead"));
    for bot in store::list_bots()? {
        let read = bot["janitorId"].as_str().is_none_or(|id| done.iter().any(|d| d == id));
        if bot["source"] != "import" || read || bot["personalityRaw"].truthy() {
            continue;
        }
        match import_definition(bot["id"].str()).await {
            Err(e) if e.code != "HTTP" => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

// ───────────── Stats ─────────────
fn older_than(date: &str, ms: i64) -> bool {
    parse_date(date).is_none_or(|at| now_ms() - at > ms)
}
pub async fn sync_stats(range: &str, min_age_hours: i64) -> Res<usize> {
    let has_analytics = endpoint("analytics").is_some();
    let previous = store::list_stats()?;
    let mut count = 0;
    for bot in store::list_bots()? {
        let fresh = previous.iter().any(|s| s["botId"] == bot["id"] && s["range"] == range && s["source"] == "janitor" && !older_than(s["takenAt"].str(), min_age_hours * 3_600_000));
        let Some(janitor_id) = bot["janitorId"].as_str().filter(|_| !fresh) else { continue };
        // Janitor n'a d'Analytics que pour les bots publiés.
        let item = if has_analytics && bot["visibility"] == "public" {
            let name = bot["chatName"].opt_text().unwrap_or_else(|| bot["title"].text());
            read("analytics", &[("id", janitor_id), ("range", range)], &format!("Analytics for {name}")).await?.into_iter().next()
        } else {
            None
        };
        if item.is_none() && bot["chats"].is_null() {
            continue;
        }
        let values = analytics_values(&item.unwrap_or(Value::Null));
        store::add_stat(merge(json!({ "botId": bot["id"], "range": range, "takenAt": now_iso(), "source": "janitor", "chats": bot["chats"], "messageCount": bot["messageCount"] }), values))?;
        count += 1;
    }
    changed(&["stats"]);
    Ok(count)
}

// ───────────── Trending ─────────────
pub fn strip_html(html: &str) -> String {
    let plain = replace_all(re!(r"(?is)<(style|script)\b.*?</\1>|<[^>]+>"), html, |_| " ".into());
    squash(&replace_all(re!(r"&(#x?[0-9a-fA-F]{1,6}|\w+);"), &plain, |c| {
        let name = c.get(1).map_or("", |m| m.as_str());
        let code = name.strip_prefix("#x").map(|h| u32::from_str_radix(h, 16)).or_else(|| name.strip_prefix('#').map(str::parse::<u32>));
        match (name, code) {
            (_, Some(code)) => code.ok().and_then(char::from_u32).filter(|c| !c.is_control()).unwrap_or(' ').to_string(),
            ("amp", _) => "&".into(),
            ("quot", _) => "\"".into(),
            ("apos" | "rsquo", _) => "’".into(),
            ("lt", _) => "<".into(),
            ("gt", _) => ">".into(),
            ("hellip", _) => "…".into(),
            ("mdash" | "ndash", _) => "–".into(),
            _ => " ".into(),
        }
    }))
}
/// Rend le nombre de lignes.
pub async fn sync_trending() -> Res<usize> {
    need("trending").await?;
    let can_read = endpoint("getCharacter").is_some();
    let old: HashMap<String, Value> = store::list_trending()?.into_iter().filter(|n| n["url"].truthy()).map(|n| (n["url"].text(), n)).collect();
    let mut details: HashMap<String, (Option<String>, Value)> = HashMap::new();
    let mut count = 0;
    for range in ["24h", "weekly"] {
        let mut batch = Vec::new();
        // 24 bots pour Discover ; la fiche complète n'est lue que pour les 6 premiers.
        for (i, item) in read("trending", &[("range", range)], &format!("Trending {range}")).await?.iter().take(24).enumerate() {
            let id = item["id"].text();
            let mut bio = item["bio"].opt_text();
            let mut tokens = opt_number(item["tokens"].num());
            if !id.is_empty() && can_read && i < 6 && (bio.is_none() || tokens.is_null()) {
                if !details.contains_key(&id) {
                    let found = match read_remote(&id).await {
                        Ok(r) => (r.values["bio"].opt_text(), r.tokens),
                        Err(e) if e.code == "HTTP" => (None, Value::Null),
                        Err(e) => return Err(e),
                    };
                    details.insert(id.clone(), found);
                }
                let known = &details[&id];
                bio = bio.or_else(|| known.0.clone());
                if tokens.is_null() {
                    tokens = known.1.clone();
                }
            }
            let url = if id.is_empty() { String::new() } else { format!("https://janitorai.com/characters/{id}") };
            let avatar = janitor_image(&item["avatar"], true);
            if let Some(a) = &avatar {
                cache_image(a).await?;
            }
            let previous = old.get(&url).unwrap_or(&Value::Null);
            let plain = bio.as_deref().map(strip_html).unwrap_or_default();
            batch.push(json!({
                "id": new_id(), "range": range, "rank": i + 1, "title": item["title"].text(), "tags": ([tags_of(&item["tags"]), to_list(&item["customTags"])].concat()),
                "bioImages": bio.as_deref().map(count_images), "tokens": tokens, "chats": opt_number(item["chats"].num()), "messageCount": opt_number(item["messageCount"].num()), "avatarStyle": previous["avatarStyle"].text(),
                "avatarUrl": avatar.and_then(|a| cached_src(&a)), "bioTone": previous["bioTone"].text(), "url": url, "source": "janitor", "fetchedAt": now_iso(),
                "description": js_slice(&plain, 1200), "creator": item["creator"].text()
            }));
        }
        store::replace_trending(range, &batch)?;
        count += batch.len();
    }
    changed(&["trending"]);
    Ok(count)
}

// ───────────── Tags ─────────────
pub async fn read_tag(tag: &str, force: bool) -> Res<Value> {
    let clean = tag.trim();
    let cached = store::list_tags()?.into_iter().find(|t| t["tag"].str().to_lowercase() == clean.to_lowercase());
    if let Some(found) = cached.as_ref().filter(|t| !force && !older_than(t["fetchedAt"].str(), 86_400_000)) {
        return Ok(found.clone());
    }
    let config = need("searchTag").await?;
    let json = call_endpoint(&config, &[("tag", clean)], &format!("Tag “{clean}”")).await?.json.unwrap_or(Value::Null);
    let items = extract(&config, &json);
    // Aucun résultat : la liste est vide, mais le total reste lisible à la racine.
    let total = items.first().and_then(|i| i["total"].num()).or_else(|| extract(&merge(config, json!({ "root": "" })), &json).first().and_then(|i| i["total"].num()));
    let top = items.first().unwrap_or(&Value::Null);
    let stat = json!({
        "tag": cached.map_or_else(|| clean.to_owned(), |c| c["tag"].text()), "total": opt_number(total.or_else(|| items.is_empty().then_some(0.0))),
        "topChats": if items.is_empty() { json!(0) } else { opt_number(top["chats"].num()) }, "topTitle": top["title"].text(), "fetchedAt": now_iso(), "source": "janitor"
    });
    store::save_tag(&stat)?;
    changed(&["tags"]);
    Ok(stat)
}

// ───────────── Media Library ─────────────
fn folder_name(id: &str) -> String {
    store::list_media_folders().unwrap_or_default().iter().find(|f| f["janitorId"] == id).and_then(|f| f["name"].opt_text()).unwrap_or_else(|| "Media Library".into())
}
pub async fn read_bot_folder(bot_id: &str) -> Res<Vec<Value>> {
    let bot = store::get_bot(bot_id)?;
    let name = bot["mediaFolder"].text();
    let id = match bot["mediaFolderId"].opt_text() {
        Some(id) => id,
        None => {
            let wanted = name.trim().to_lowercase();
            let known = store::list_media_folders()?.iter().find(|f| f["janitorId"] != MEDIA_ROOT && f["name"].str().to_lowercase() == wanted).map(|f| f["janitorId"].text());
            let id = match known {
                Some(id) => id,
                None => media_folders(MEDIA_ROOT).await?.iter().find(|f| f["name"].str().to_lowercase() == wanted).map(|f| f["id"].text()).ok_or_else(|| app(format!("No “{name}” folder in your Media Library.")))?,
            };
            store::update_bot(bot_id, json!({ "mediaFolderId": id }))?;
            store::tick(bot_id, &["folder"])?;
            id
        }
    };
    media_files(&id, &name).await
}
/// Copie locale de la Media Library : images à la racine, dossiers, sous-dossiers et leurs images.
async fn sync_media() -> Res<()> {
    let mut found = vec![json!({ "janitorId": MEDIA_ROOT, "name": "", "parentId": null, "files": media_files(MEDIA_ROOT, "Media Library").await?, "fetchedAt": now_iso() })];
    let mut todo = std::collections::VecDeque::from(media_folders(MEDIA_ROOT).await?);
    while let Some(folder) = todo.pop_front() {
        let id = folder["id"].text();
        if found.iter().any(|f| f["janitorId"] == id.as_str()) {
            continue;
        }
        let files = media_files(&id, folder["name"].str()).await?;
        found.push(json!({ "janitorId": id, "name": folder["name"], "parentId": folder["parentId"], "files": files, "fetchedAt": now_iso() }));
        todo.extend(media_folders(&id).await?.into_iter().filter(|f| f["id"] != id.as_str()));
    }
    store::replace_media_folders(&found)?;
    settings::set_flag("mediaSyncedAt", json!(now_iso()))?;
    changed(&["media"]);
    Ok(())
}
/// Relit un seul dossier : ses images et ses sous-dossiers directs.
pub async fn refresh_folder(id: &str) -> Res<()> {
    let files = media_files(id, &folder_name(id)).await?;
    let children: Vec<Value> = media_folders(id).await?.into_iter().filter(|f| f["id"] != id).collect();
    let at = now_iso();
    let list = store::list_media_folders()?;
    let known = |wanted: &str| list.iter().find(|f| f["janitorId"] == wanted);
    let mut next: Vec<Value> = list.iter().filter(|f| {
        let own = f["janitorId"].str();
        own != id && !children.iter().any(|c| c["id"] == own) && !(own != MEDIA_ROOT && f["parentId"].str() == id)
    }).cloned().collect();
    let own = known(id).cloned().unwrap_or_else(|| json!({ "janitorId": id, "name": "", "parentId": null }));
    next.push(merge(own, json!({ "files": files, "fetchedAt": at })));
    for c in &children {
        next.push(json!({ "janitorId": c["id"], "name": c["name"], "parentId": c["parentId"], "files": known(c["id"].str()).map_or(json!([]), |f| f["files"].clone()), "fetchedAt": at }));
    }
    store::replace_media_folders(&next)?;
    changed(&["media"]);
    Ok(())
}

// ───────────── Lorebooks ─────────────
pub async fn sync_lorebooks() -> Res<usize> {
    let paged = need("myLorebooks").await?["url"].str().contains("{page}");
    let mut found: Vec<Value> = Vec::new();
    for page in 1..=50 {
        let items = read("myLorebooks", &[("page", &page.to_string())], &format!("My lorebooks, page {page}")).await?;
        let before = found.len();
        for item in items {
            let id = item["id"].text();
            if id.is_empty() || found.iter().any(|f| f["id"] == id.as_str()) {
                continue;
            }
            let entries = item["entries"].as_array().map_or_else(|| opt_number(item["entries"].num()), |e| json!(e.len()));
            let characters = match to_list(&item["characterIds"]) {
                list if list.is_empty() => item["characters"].items().iter().map(|c| [c.text(), c["id"].text(), c["name"].text()].into_iter().find(|t| !t.is_empty()).unwrap_or_default()).filter(|t| !t.is_empty()).collect(),
                list => list,
            };
            found.push(json!({
                "id": id, "janitorId": id, "draft": false, "name": item["name"].opt_text().unwrap_or_else(|| "Untitled".into()), "entries": entries, "characters": characters,
                "theme": item["theme"].text(), "imageUrl": item["imageUrl"].text(), "messages": opt_number(item["messages"].num()), "kind": item["kind"].opt_text().unwrap_or_else(|| "lorebook".into()),
                "updatedAt": item["updatedAt"].opt_text(), "fetchedAt": now_iso()
            }));
        }
        if !paged || found.len() == before {
            break;
        }
    }
    store::replace_lorebooks(&found)?;
    changed(&["lorebooks"]);
    Ok(found.len())
}

/// Tout ce qui est validé. Une lecture en échec n'empêche pas les suivantes, sauf blocage ou session expirée.
pub async fn sync_all(quiet: bool) -> Res<()> {
    let mut failures: Vec<String> = Vec::new();
    let result = steps(quiet, &mut failures).await;
    match result {
        Err(e) if e.code == "BLOCKED" => return Ok(()),
        other => other?,
    }
    if !failures.is_empty() {
        // Janitor a peut-être changé : l'app reconnaît de nouveau ses lectures toute seule, au plus une fois par heure.
        super::setup::relearn_later();
        notify("warning", format!("Partial sync. Failed: {}. The app will check Janitor’s addresses again by itself.", failures.join("; ")));
    }
    Ok(())
}
async fn step(failures: &mut Vec<String>, op: &str, label: &str, work: impl Future<Output = Res<()>>) -> Res<bool> {
    if endpoint(op).is_none() {
        return Ok(false);
    }
    match work.await {
        Ok(()) => Ok(true),
        Err(error) if error.stops_all() => Err(error),
        Err(error) => {
            failures.push(format!("{label} ({error})"));
            Ok(false)
        }
    }
}
async fn steps(quiet: bool, failures: &mut Vec<String>) -> Res<()> {
    step(failures, "profile", "profile", sync_profile()).await?;
    // Sans liste sûre de mes bots, on ne lit ni leurs fiches ni leurs stats.
    let listed = step(failures, "myCharacters", "bots", async { sync_bots().await.map(drop) }).await?;
    if listed {
        step(failures, "getCharacter", "bot definitions", sync_definitions()).await?;
        step(failures, "getCharacter", "initial messages", sync_messages()).await?;
    }
    step(failures, "myCharacters", "official tags", async { official_tags().await.map(drop) }).await?;
    step(failures, "myLorebooks", "lorebooks", async { sync_lorebooks().await.map(drop) }).await?;
    let due = |flag: &str| !quiet || older_than(settings::flag(flag).str(), 12 * 3_600_000);
    // Une copie faite par une version plus ancienne n'a pas la racine : on la refait.
    if due("mediaSyncedAt") || !store::list_media_folders()?.iter().any(|f| f["janitorId"] == MEDIA_ROOT) {
        step(failures, "myCharacters", "Media Library", async { sync_media().await }).await?;
    }
    if listed {
        let age = if quiet { 6 } else { 0 };
        step(failures, "myCharacters", "stats", async {
            sync_stats("all", age).await?;
            sync_stats("7d", age).await.map(drop)
        }).await?;
    }
    if due("trendingSyncedAt") {
        step(failures, "trending", "Trending", async {
            sync_trending().await?;
            settings::set_flag("trendingSyncedAt", json!(now_iso()))
        }).await?;
    }
    Ok(())
}
/// Synchronisation silencieuse : au lancement et toutes les 6 heures.
pub async fn auto_sync() {
    if let Err(error) = sync_all(true).await && !matches!(error.code, "BLOCKED" | "EXPIRED") {
        notify("warning", format!("Sync interrupted. {error}"));
    }
}
