//! Mes données : bots, messages, images, versions, tendances, lorebooks, journal.
use std::collections::HashMap;
use std::path::PathBuf;

use serde_json::{Value, json};

use crate::args;
use crate::db::{Table, all, one, run, transaction};
use crate::error::{Res, app, fail};
use crate::re;
use crate::rules::SHARED;
use crate::settings;
use crate::team::touched;
use crate::util::{Js, encode, is_match, js_slice, merge, new_id, now_iso, parse_date, replace_all, stem, to_list};

const BOTS: Table = Table {
    name: "bots",
    columns: &["id", "janitorId", "title", "chatName", "status", "source", "concept", "sections", "personalityRaw", "scenario", "exampleDialogs", "tags", "customTags", "nsfw", "showDefinition",
        "allowProxy", "visibility", "bio", "script", "avatarUrl", "attitude", "avatarStyle", "music", "lorebooks", "mediaFolder", "mediaFolderId", "plannedAt", "publishedAt", "chats", "messageCount", "remoteTokens",
        "bioImageCount", "checklist", "remote", "folder", "createdAt", "updatedAt"],
    json: &["concept", "sections", "tags", "customTags", "bio", "script", "checklist", "remote", "lorebooks"],
    bool: &["nsfw", "showDefinition", "allowProxy"],
};
const MESSAGES: Table = Table { name: "messages", columns: &["id", "botId", "position", "cardTitle", "content", "isCustom", "isSelected"], json: &[], bool: &["isCustom", "isSelected"] };
const IMAGES: Table = Table {
    name: "images",
    columns: &["id", "botId", "slot", "position", "file", "isPrivate", "qc", "qcStatus", "mediaUrl", "chosen", "prompt", "createdAt", "meta"],
    json: &["qc", "meta"],
    bool: &["isPrivate", "chosen"],
};
const STATS: Table = Table {
    name: "stats",
    columns: &["id", "botId", "range", "takenAt", "source", "chats", "messageCount", "newChats", "pageViews", "chatRate", "messagesPerChatter", "sessionSeconds", "favorites", "quickSkips"],
    json: &[],
    bool: &[],
};
const TRENDING: Table = Table {
    name: "trending",
    columns: &["id", "range", "rank", "title", "tags", "bioImages", "tokens", "chats", "messageCount", "avatarStyle", "avatarUrl", "bioTone", "url", "source", "fetchedAt", "description", "creator"],
    json: &["tags"],
    bool: &[],
};

// ───────────── Dossiers ─────────────
pub fn bots_root() -> PathBuf {
    PathBuf::from(settings::text("storageDir")).join("bots")
}
pub fn image_dir(folder: &str, private: bool) -> PathBuf {
    bots_root().join(folder).join(if private { "perso" } else { "public" })
}
pub fn image_path(folder: &str, image: &Value) -> PathBuf {
    image_dir(folder, image["isPrivate"].is_true()).join(image["file"].str())
}
/// Lettres simples : « Élodie & Co » → « Elodie-Co ».
fn plain_name(title: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    let kept: String = title.nfkd().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | ' ' | '-')).collect();
    let name: String = kept.split_whitespace().collect::<Vec<_>>().join("-").chars().take(60).collect();
    // Windows garde ces noms pour lui : aucun dossier ne peut les porter.
    let reserved = is_match(re!("(?i)^(con|prn|aux|nul|com[0-9]|lpt[0-9])$"), &name);
    if name.is_empty() || reserved { format!("bot{}{name}", if reserved { "-" } else { "" }) } else { name }
}
fn free_folder(title: &str) -> Res<String> {
    let base = plain_name(title);
    for i in 1.. {
        let name = if i == 1 { base.clone() } else { format!("{base}-{i}") };
        if one("SELECT 1 FROM bots WHERE folder = ? COLLATE NOCASE", args![name])?.is_none() && !bots_root().join(&name).exists() {
            return Ok(name);
        }
    }
    unreachable!()
}

// ───────────── Bots ─────────────
pub fn get_bot(id: &str) -> Res<Value> {
    one("SELECT * FROM bots WHERE id = ?", args![id])?.map(|r| BOTS.read(&r)).ok_or_else(|| app("This bot no longer exists."))
}
pub fn list_bots() -> Res<Vec<Value>> {
    Ok(all("SELECT * FROM bots ORDER BY COALESCE(published_at, planned_at, created_at) DESC", &[])?.iter().map(|r| BOTS.read(r)).collect())
}
pub fn find_by_janitor_id(id: &str) -> Res<Option<Value>> {
    Ok(one("SELECT * FROM bots WHERE janitor_id = ?", args![id])?.map(|r| BOTS.read(&r)))
}
pub fn list_cards(cached: impl Fn(&str) -> Option<String>) -> Res<Vec<Value>> {
    list_bots()?.into_iter().map(|bot| {
        let images = list_images(bot["id"].str())?;
        let avatars = || images.iter().filter(|i| i["slot"] == "avatar");
        let mine = avatars().find(|i| i["chosen"].is_true()).or_else(|| avatars().next()).map(|i| i["src"].clone());
        let image = mine.unwrap_or_else(|| json!(bot["avatarUrl"].as_str().and_then(&cached)));
        Ok(merge(bot, json!({ "avatarImage": image })))
    }).collect()
}
/// Europe/Paris suit l'heure d'été ; un autre fuseau devient un décalage fixe, celui d'aujourd'hui.
fn script_timezone(zone: &str) -> Value {
    if zone != "Europe/Paris" && let Ok(tz) = jiff::tz::TimeZone::get(zone) {
        let hours = tz.to_offset(jiff::Timestamp::now()).seconds() / 3600;
        return json!({ "timezone": "fixed", "offsetHours": hours });
    }
    json!({ "timezone": "paris", "offsetHours": 0 })
}

pub fn create_bot(title: &str, source: &str, extra: Value) -> Res<Value> {
    let at = now_iso();
    let id = new_id();
    let folder = free_folder(&extra["chatName"].opt_text().unwrap_or_else(|| title.to_owned()))?;
    let base = json!({
        "id": id, "janitorId": null, "title": title, "chatName": "", "status": "idee", "source": source, "concept": null, "sections": SHARED["emptySections"], "personalityRaw": null, "scenario": "",
        "exampleDialogs": "", "tags": [], "customTags": [], "nsfw": true, "showDefinition": false, "allowProxy": false, "visibility": "private",
        "bio": merge(SHARED["defaultBio"].clone(), json!({ "manualHtml": "" })), "script": merge(SHARED["emptyScript"].clone(), script_timezone(&settings::text("timezone"))),
        "avatarUrl": null, "attitude": "", "avatarStyle": "", "music": "", "lorebooks": null, "mediaFolder": folder, "mediaFolderId": null, "plannedAt": null, "publishedAt": null, "chats": null, "messageCount": null,
        "remoteTokens": null, "bioImageCount": null, "checklist": {}, "remote": {}
    });
    let bot = merge(merge(base, extra), json!({ "folder": folder, "createdAt": at, "updatedAt": at }));
    transaction(|| {
        BOTS.insert(&bot)?;
        // Un seul message au départ, comme sur Janitor : on en ajoute d'autres depuis la fiche.
        save_messages(&[json!({ "id": new_id(), "botId": id, "position": 0, "cardTitle": "", "content": "", "isCustom": false, "isSelected": true })])
    })?;
    for private in [false, true] {
        std::fs::create_dir_all(image_dir(&folder, private))?;
    }
    Ok(bot)
}
pub fn update_bot(id: &str, patch: Value) -> Res<Value> {
    let mut next = patch.object();
    let shown = next.get("showDefinition").cloned().map_or_else(|| get_bot(id).map(|b| b["showDefinition"].clone()), Ok)?;
    // Activer Show definition active toujours Proxy ; couper Proxy coupe Show definition.
    if next.get("showDefinition").is_some_and(Js::is_true) {
        next.insert("allowProxy".into(), json!(true));
    } else if next.get("allowProxy") == Some(&json!(false)) && shown.is_true() {
        next.insert("showDefinition".into(), json!(false));
    }
    next.insert("updatedAt".into(), json!(now_iso()));
    BOTS.patch(id, &Value::Object(next), |c| !matches!(c, "source" | "folder" | "createdAt"))?;
    touched(id);
    get_bot(id)
}
/// Dates venues de Janitor. Une date vide laisse celle d'ici.
pub fn set_dates(id: &str, created: &str, updated: &str) -> Res<()> {
    let utc = |date: &str| parse_date(date).map(crate::util::iso);
    run("UPDATE bots SET created_at = COALESCE(?, created_at), updated_at = COALESCE(?, updated_at) WHERE id = ?", args![utc(created), utc(updated), id]).map(drop)
}
/// Travail fait ici, et nulle part ailleurs : images, versions, script, textes retouchés, date prévue.
pub fn has_local_work(bot: &Value) -> Res<bool> {
    let remote = &bot["remote"];
    let edited = |mine: &Value, key: &str| remote.get(key).is_some() && mine != &remote[key];
    let id = args![bot["id"]];
    Ok(bot["source"] == "local" || !bot["concept"].is_null() || !bot["plannedAt"].is_null() || !bot["script"]["rules"].items().is_empty()
        || one("SELECT 1 FROM images WHERE bot_id = ?", id)?.is_some() || one("SELECT 1 FROM versions WHERE bot_id = ?", id)?.is_some()
        || edited(&bot["title"], "title") || edited(&bot["scenario"], "scenario")
        || (bot["personalityRaw"].truthy() && edited(&bot["personalityRaw"], "personality"))
        || (bot["bio"]["manualHtml"].truthy() && edited(&bot["bio"]["manualHtml"], "bio")))
}
pub fn remove_bot(id: &str) -> Res<()> {
    let bot = get_bot(id)?;
    let folder = bot["folder"].str();
    run("DELETE FROM bots WHERE id = ?", args![id])?;
    // Un nom vide ou remontant effacerait autre chose que ce bot.
    if !folder.is_empty() && !folder.contains(['/', '\\']) && !folder.starts_with('.') {
        let _ = std::fs::remove_dir_all(bots_root().join(folder));
    }
    Ok(())
}

// ───────────── Messages ─────────────
pub fn list_messages(bot_id: &str) -> Res<Vec<Value>> {
    Ok(all("SELECT * FROM messages WHERE bot_id = ? ORDER BY position", args![bot_id])?.iter().map(|r| MESSAGES.read(r)).collect())
}
pub fn save_messages(messages: &[Value]) -> Res<()> {
    let Some(first) = messages.first().filter(|m| m["botId"].truthy()) else { return Ok(()) };
    let bot_id = &first["botId"];
    if messages.iter().any(|m| &m["botId"] != bot_id) {
        return fail("Messages from several bots mixed together.");
    }
    let selected = &messages.iter().find(|m| m["isSelected"].is_true()).unwrap_or(first)["id"];
    transaction(|| {
        run("DELETE FROM messages WHERE bot_id = ?", args![bot_id])?;
        for m in messages {
            MESSAGES.insert(&merge(m.clone(), json!({ "isSelected": &m["id"] == selected })))?;
        }
        touched(bot_id.str());
        Ok(())
    })
}
/// Messages tout neufs, dans l'ordre ; le premier est choisi.
pub fn save_texts(bot_id: &str, texts: &[String], before: &[Value]) -> Res<()> {
    let list: Vec<Value> = texts.iter().enumerate().map(|(position, content)| {
        // Les titres de cartes déjà écrits restent attachés au même message.
        let old = before.iter().find(|m| m["content"] == content.as_str()).or_else(|| before.get(position)).unwrap_or(&Value::Null);
        json!({ "id": new_id(), "botId": bot_id, "position": position, "cardTitle": old["cardTitle"].str(), "content": content, "isCustom": old["isCustom"].is_true(), "isSelected": position == 0 })
    }).collect();
    save_messages(&list)
}

// ───────────── Images ─────────────
const WITH_FOLDER: &str = "SELECT i.*, b.folder AS bot_folder FROM images i JOIN bots b ON b.id = i.bot_id WHERE";
fn image(row: &Value) -> Value {
    let out = IMAGES.read(row);
    let src = format!("jcs://bots/{}/{}/{}", encode(row["bot_folder"].str()), if out["isPrivate"].is_true() { "perso" } else { "public" }, encode(out["file"].str()));
    merge(out, json!({ "src": src }))
}
pub fn list_images(bot_id: &str) -> Res<Vec<Value>> {
    Ok(all(&format!("{WITH_FOLDER} i.bot_id = ? ORDER BY i.slot, i.position, i.created_at"), args![bot_id])?.iter().map(image).collect())
}
pub fn get_image(id: &str) -> Res<Value> {
    one(&format!("{WITH_FOLDER} i.id = ?"), args![id])?.map(|r| image(&r)).ok_or_else(|| app("This image no longer exists."))
}
/// Nom prévisible (slot-n), utilisé pour retrouver l'adresse dans la Media Library.
pub fn free_image_name(folder: &str, slot: &str, ext: &str) -> Res<String> {
    let dir = image_dir(folder, slot == "perso");
    std::fs::create_dir_all(&dir)?;
    let names: std::collections::HashSet<String> = std::fs::read_dir(dir)?.flatten().map(|e| stem(&e.file_name().to_string_lossy()).to_owned()).collect();
    let name = (1..).map(|i| format!("{folder}-{slot}-{i:02}")).find(|n| !names.contains(n)).expect("free name");
    Ok(format!("{name}.{ext}"))
}
pub fn add_image(bot_id: &str, slot: &str, file: &str, extra: Value) -> Res<String> {
    let id = new_id();
    let position = one("SELECT COALESCE(MAX(position), -1) + 1 AS n FROM images WHERE bot_id = ? AND slot = ?", args![bot_id, slot])?.map_or(json!(0), |r| r["n"].clone());
    IMAGES.insert(&merge(json!({
        "id": id, "botId": bot_id, "slot": slot, "position": position, "file": file, "isPrivate": slot == "perso", "qc": {}, "qcStatus": "todo", "mediaUrl": "", "chosen": false, "prompt": "",
        "createdAt": now_iso(), "meta": {}
    }), extra))?;
    touched(bot_id);
    Ok(id)
}
pub fn update_image(id: &str, patch: &Value) -> Res<()> {
    let image = get_image(id)?;
    let private = image["isPrivate"].is_true();
    touched(image["botId"].str());
    if patch.get("slot").is_some() && (patch["slot"] == "perso") != private {
        return fail("An image can’t move from the perso folder to the public folder, or back.");
    }
    if private && patch["mediaUrl"].truthy() {
        return fail("A perso image has no public URL.");
    }
    transaction(|| {
        if patch["chosen"].is_true() {
            run("UPDATE images SET chosen = 0 WHERE bot_id = ? AND slot = ?", args![image["botId"], image["slot"]])?;
        }
        IMAGES.patch(id, patch, |c| matches!(c, "position" | "qc" | "qcStatus" | "mediaUrl" | "chosen" | "slot"))
    })
}
pub fn remove_image(id: &str) -> Res<()> {
    let image = get_image(id)?;
    let folder = get_bot(image["botId"].str())?["folder"].text();
    run("DELETE FROM images WHERE id = ?", args![id])?;
    touched(image["botId"].str());
    let _ = std::fs::remove_file(image_path(&folder, &image));
    Ok(())
}

// ───────────── Versions ─────────────
pub fn snapshot_local(bot_id: &str, note: &str) -> Res<()> {
    save_version(bot_id, "local", note, &json!({ "bot": get_bot(bot_id)?, "messages": list_messages(bot_id)? }))?;
    // On garde les 50 dernières versions locales ; les versions distantes ne sont jamais purgées.
    run("DELETE FROM versions WHERE bot_id = ? AND origin = 'local' AND id NOT IN (SELECT id FROM versions WHERE bot_id = ? AND origin = 'local' ORDER BY created_at DESC LIMIT 50)", args![bot_id, bot_id])?;
    Ok(())
}
pub fn save_version(bot_id: &str, origin: &str, note: &str, snapshot: &Value) -> Res<()> {
    run("INSERT INTO versions (id, bot_id, origin, note, snapshot, created_at) VALUES (?,?,?,?,?,?)", args![new_id(), bot_id, origin, note, snapshot.to_string(), now_iso()])?;
    Ok(())
}
pub fn list_versions(bot_id: &str) -> Res<Vec<Value>> {
    all("SELECT id, bot_id AS botId, origin, note, created_at AS createdAt FROM versions WHERE bot_id = ? ORDER BY created_at DESC", args![bot_id])
}
pub fn get_version(id: &str) -> Res<Value> {
    let row = one("SELECT id, bot_id AS botId, origin, note, created_at AS createdAt, snapshot FROM versions WHERE id = ?", args![id])?.ok_or_else(|| app("Version not found."))?;
    let snapshot: Value = serde_json::from_str(row["snapshot"].str())?;
    Ok(merge(row, json!({ "snapshot": snapshot })))
}
/// Seulement les clés présentes.
fn pick(from: &Value, keys: &[&str]) -> Value {
    Value::Object(keys.iter().filter_map(|k| from.get(k).map(|v| ((*k).to_owned(), v.clone()))).collect())
}
/// Remet une version dans la fiche, sans rien envoyer. L'état actuel est gardé comme version avant.
pub fn restore_local(version_id: &str) -> Res<()> {
    let version = get_version(version_id)?;
    let bot_id = version["botId"].str();
    let saved = &version["snapshot"];
    snapshot_local(bot_id, "Before going back")?;
    transaction(|| {
        if version["origin"] == "remote" {
            let mut patch = saved.object();
            patch.shift_remove("lorebooks");
            patch.shift_remove("greetings");
            if let Some(personality) = patch.shift_remove("personality") {
                patch.insert("personalityRaw".into(), personality);
            }
            if let Some(bio) = patch.shift_remove("bio") {
                patch.insert("bio".into(), merge(get_bot(bot_id)?["bio"].clone(), json!({ "manualHtml": bio })));
            }
            update_bot(bot_id, Value::Object(patch))?;
            let texts = to_list(&saved["greetings"]);
            return if texts.is_empty() { Ok(()) } else { save_texts(bot_id, &texts, &[]) };
        }
        update_bot(bot_id, pick(&saved["bot"], &["title", "chatName", "sections", "personalityRaw", "scenario", "exampleDialogs", "tags", "customTags", "nsfw", "showDefinition", "allowProxy", "bio", "script", "music"]))?;
        save_messages(saved["messages"].items())
    })
}

// ───────────── Trending, tags, stats, journal ─────────────
pub fn list_trending() -> Res<Vec<Value>> {
    Ok(all("SELECT * FROM trending ORDER BY range, rank", &[])?.iter().map(|r| TRENDING.read(r)).collect())
}
pub fn replace_trending(range: &str, notes: &[Value]) -> Res<()> {
    transaction(|| {
        run("DELETE FROM trending WHERE range = ? AND source != 'manuel'", args![range])?;
        notes.iter().try_for_each(|n| TRENDING.insert(n))
    })
}
pub fn list_tags() -> Res<Vec<Value>> {
    all("SELECT tag, total, top_chats AS topChats, top_title AS topTitle, fetched_at AS fetchedAt, source FROM tag_stats ORDER BY tag", &[])
}
pub fn save_tag(s: &Value) -> Res<()> {
    run("INSERT INTO tag_stats (tag, total, top_chats, top_title, source, fetched_at) VALUES (?,?,?,?,?,?) ON CONFLICT(tag) DO UPDATE SET total=excluded.total, top_chats=excluded.top_chats, top_title=excluded.top_title, source=excluded.source, fetched_at=excluded.fetched_at",
        args![s["tag"], s["total"], s["topChats"], s["topTitle"], s["source"], s["fetchedAt"]]).map(|_| ())
}
pub fn list_stats() -> Res<Vec<Value>> {
    Ok(all("SELECT * FROM stats ORDER BY taken_at", &[])?.iter().map(|r| STATS.read(r)).collect())
}
pub fn add_stat(stat: Value) -> Res<()> {
    STATS.insert(&merge(stat, json!({ "id": new_id() })))
}
/// before vaut Null quand il n'y avait rien.
pub fn add_log(entry: Value) -> Res<()> {
    run("INSERT INTO action_log (id, at, bot_id, bot_title, action, field, before, after, ok, detail) VALUES (?,?,?,?,?,?,?,?,?,?)",
        args![new_id(), now_iso(), entry["botId"], entry["botTitle"], entry["action"], entry["field"], entry["before"], entry["after"], entry["ok"], entry["detail"]]).map(|_| ())
}
pub fn list_log() -> Res<Vec<Value>> {
    Ok(all("SELECT id, at, bot_id AS botId, bot_title AS botTitle, action, field, before, after, ok, detail FROM action_log ORDER BY at DESC, rowid DESC LIMIT 500", &[])?.into_iter()
        .map(|r| { let ok = r["ok"] == 1; merge(r, json!({ "ok": ok })) }).collect())
}

// ───────────── Lorebooks ─────────────
fn parsed(row: &Value, key: &str) -> Value {
    serde_json::from_str(row[key].str()).unwrap_or(Value::Null)
}
/// Mes lorebooks sur Janitor, avec par-dessus mes brouillons.
pub fn list_lorebooks() -> Res<Vec<Value>> {
    let drafts: Vec<(Value, Value)> = all("SELECT data, updated_at FROM lorebook_drafts ORDER BY updated_at DESC", &[])?.iter().map(|r| (parsed(r, "data"), r["updated_at"].clone())).collect();
    let places: HashMap<String, Value> = all("SELECT lorebook_id, folder_id FROM lorebook_places", &[])?.into_iter().map(|p| (p["lorebook_id"].text(), p["folder_id"].clone())).collect();
    let place = |id: &Value| places.get(id.str()).cloned();
    let mut out: Vec<Value> = drafts.iter().filter(|(d, _)| !d["janitorId"].truthy()).map(|(d, at)| json!({
        "folderId": place(&d["id"]), "id": d["id"], "janitorId": "", "draft": true, "name": d["title"].opt_text().unwrap_or_else(|| "Untitled".into()), "entries": d["entries"].items().len(), "characters": d["characters"], "theme": d["theme"], "imageUrl": d["imageUrl"], "messages": null, "kind": "lorebook", "updatedAt": at, "fetchedAt": at
    })).collect();
    for r in all("SELECT * FROM lorebooks ORDER BY name COLLATE NOCASE", &[])? {
        let mine = drafts.iter().find(|(d, _)| d["janitorId"] == r["janitor_id"] && d["dirty"].is_true());
        let name = mine.and_then(|(d, _)| d["title"].opt_text()).unwrap_or_else(|| r["name"].text());
        // Rangé avant sa première publication : sa place porte encore l'identifiant du brouillon.
        let folder = place(&r["janitor_id"]).or_else(|| drafts.iter().find(|(d, _)| d["janitorId"] == r["janitor_id"]).and_then(|(d, _)| place(&d["id"])));
        out.push(json!({
            "folderId": folder, "id": r["janitor_id"], "janitorId": r["janitor_id"], "draft": mine.is_some(), "name": name, "entries": mine.map_or(r["entries"].clone(), |(d, _)| json!(d["entries"].items().len())),
            "characters": parsed(&r, "characters"), "theme": r["theme"], "imageUrl": r["image_url"], "messages": r["messages"], "kind": r["kind"], "updatedAt": r["updated_at"], "fetchedAt": r["fetched_at"]
        }));
    }
    Ok(out)
}
pub fn lorebook_folders() -> Res<Vec<Value>> {
    all("SELECT id, name FROM lorebook_folders ORDER BY name COLLATE NOCASE, created_at", &[])
}
/// Sans id : un nouveau dossier.
pub fn save_lorebook_folder(id: Option<&str>, name: &str) -> Res<Value> {
    let name = js_slice(name.trim(), 80);
    if name.is_empty() {
        return fail("A folder needs a name.");
    }
    let id = id.map_or_else(new_id, str::to_owned);
    run("INSERT INTO lorebook_folders (id, name, created_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name = excluded.name", args![id, name, now_iso()])?;
    Ok(json!({ "id": id, "name": name }))
}
/// Les lorebooks du dossier restent : ils retournent dans la liste.
pub fn remove_lorebook_folder(id: &str) -> Res<()> {
    run("DELETE FROM lorebook_folders WHERE id = ?", args![id]).map(|_| ())
}
pub fn place_lorebook(id: &str, folder: Option<&str>) -> Res<()> {
    transaction(|| {
        forget_place(id)?;
        if let Some(folder) = folder {
            if one("SELECT 1 FROM lorebook_folders WHERE id = ?", args![folder])?.is_none() {
                return fail("This folder no longer exists.");
            }
            run("INSERT INTO lorebook_places (lorebook_id, folder_id) VALUES (?,?)", args![id, folder])?;
        }
        Ok(())
    })
}
/// Un lorebook a deux noms possibles : celui de son brouillon et celui de Janitor.
fn forget_place(id: &str) -> Res<()> {
    run("DELETE FROM lorebook_places WHERE lorebook_id = ?1 OR lorebook_id IN (SELECT id FROM lorebook_drafts WHERE janitor_id = ?1) OR lorebook_id IN (SELECT janitor_id FROM lorebook_drafts WHERE id = ?1)", args![id]).map(|_| ())
}
pub fn lorebook_draft(id: &str) -> Res<Option<Value>> {
    Ok(one("SELECT data FROM lorebook_drafts WHERE id = ? OR janitor_id = ?", args![id, id])?.map(|r| parsed(&r, "data")))
}
pub fn save_lorebook_draft(doc: &Value) -> Res<()> {
    run("INSERT INTO lorebook_drafts (id, janitor_id, data, updated_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET janitor_id = excluded.janitor_id, data = excluded.data, updated_at = excluded.updated_at",
        args![doc["id"], doc["janitorId"], doc.to_string(), now_iso()])?;
    touched(doc["id"].str());
    Ok(())
}
pub fn remove_lorebook_draft(id: &str) -> Res<()> {
    forget_place(id)?;
    run("DELETE FROM lorebook_drafts WHERE id = ? OR janitor_id = ?", args![id, id]).map(|_| ())
}
pub fn remove_lorebook_mirror(janitor_id: &str) -> Res<()> {
    run("DELETE FROM lorebooks WHERE janitor_id = ?", args![janitor_id]).map(|_| ())
}
/// Miroir de mon compte : les lorebooks supprimés sur Janitor disparaissent aussi ici.
pub fn replace_lorebooks(list: &[Value]) -> Res<()> {
    transaction(|| {
        run("DELETE FROM lorebooks", &[])?;
        for l in list {
            run("INSERT OR REPLACE INTO lorebooks (janitor_id, name, entries, characters, theme, image_url, messages, kind, updated_at, fetched_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                args![l["janitorId"], l["name"], l["entries"], l["characters"].to_string(), l["theme"], l["imageUrl"], l["messages"], l["kind"], l["updatedAt"], l["fetchedAt"]])?;
        }
        Ok(())
    })
}

// ───────────── Media Library ─────────────
pub fn list_media_folders() -> Res<Vec<Value>> {
    Ok(all("SELECT janitor_id AS janitorId, name, parent_id AS parentId, files, fetched_at AS fetchedAt FROM media_folders ORDER BY name COLLATE NOCASE", &[])?.into_iter()
        .map(|r| { let files = parsed(&r, "files"); merge(r, json!({ "files": files })) }).collect())
}
/// Miroir de ma Media Library : un dossier supprimé sur Janitor disparaît aussi ici.
pub fn replace_media_folders(list: &[Value]) -> Res<()> {
    transaction(|| {
        run("DELETE FROM media_folders", &[])?;
        for f in list {
            run("INSERT OR REPLACE INTO media_folders (janitor_id, name, parent_id, files, fetched_at) VALUES (?,?,?,?,?)", args![f["janitorId"], f["name"], f["parentId"], f["files"].to_string(), f["fetchedAt"]])?;
        }
        Ok(())
    })
}

/// « Lighthouse-top-01.webp » et « lighthouse_top_01 » sont la même image.
fn slug(name: &str) -> String {
    replace_all(re!("[^a-z0-9]+"), stem(&name.to_lowercase()), |_| "-".into())
}
/// Relie mes images locales à celles de la Media Library, d'après leur nom.
pub fn match_urls(bot_id: &str, media: &[Value]) -> Res<usize> {
    let mut count = 0;
    for image in list_images(bot_id)?.iter().filter(|i| !i["isPrivate"].is_true()) {
        let wanted = slug(image["file"].str());
        let last = |m: &Value| crate::util::decode(m["url"].str().split('?').next().unwrap_or("").rsplit('/').next().unwrap_or(""));
        let hit = media.iter().find(|m| slug(m["name"].str()) == wanted).or_else(|| media.iter().find(|m| slug(&last(m)) == wanted));
        if let Some(url) = hit.map(|m| &m["url"]).filter(|u| *u != &image["mediaUrl"]) {
            update_image(image["id"].str(), &json!({ "mediaUrl": url }))?;
            count += 1;
        }
    }
    let waiting = list_images(bot_id)?.iter().any(|i| !i["isPrivate"].is_true() && i["qcStatus"] == "ok" && !matches!(i["slot"].str(), "design" | "avatar" | "avatar_white") && i["mediaUrl"].str().is_empty());
    if count > 0 && !waiting {
        tick(bot_id, &["folder", "uploaded", "urls"])?;
    }
    Ok(count)
}
/// Coche des étapes de la liste d'un bot.
pub fn tick(bot_id: &str, steps: &[&str]) -> Res<()> {
    let done: serde_json::Map<String, Value> = steps.iter().map(|s| ((*s).to_owned(), json!(true))).collect();
    let checklist = merge(get_bot(bot_id)?["checklist"].clone(), Value::Object(done));
    update_bot(bot_id, json!({ "checklist": checklist })).map(|_| ())
}

